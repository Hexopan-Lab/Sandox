import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createServer } from '../src/main/mcp'

interface Reply {
  result?: { content?: { text: string }[]; isError?: boolean; tools?: { name: string }[]; protocolVersion?: string }
  error?: { code: number }
}

describe('MCP server', () => {
  let root = ''
  let id = 0
  const call = async (server: ReturnType<typeof createServer>, name: string, args: Record<string, unknown> = {}): Promise<{ text: string; isError: boolean }> => {
    const reply = (await server.handle({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } })) as Reply
    return { text: reply.result?.content?.[0]?.text ?? '', isError: reply.result?.isError === true }
  }

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'sandox-mcp-'))
    await mkdir(join(root, 'Media'))
    await writeFile(join(root, 'Ideas.md'), '---\ntags: [seed]\n---\n# Ideas\n\nWatch [[Lecture.mp4#t=2:05]] about attention.')
    await writeFile(join(root, 'Media/Lecture.mp4'), 'video')
    await writeFile(join(root, 'Media/Lecture.vtt'), 'WEBVTT\n\n00:01.000 --> 00:04.000\nAttention is all you need.\n')
  })
  afterEach(() => rm(root, { recursive: true, force: true }))

  it('answers the handshake and lists read-only tools by default', async () => {
    const server = createServer(root, false)
    const init = (await server.handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } })) as Reply
    expect(init.result?.protocolVersion).toBe('2025-03-26')
    expect(await server.handle({ jsonrpc: '2.0', method: 'notifications/initialized' })).toBeNull()
    const list = (await server.handle({ jsonrpc: '2.0', id: 2, method: 'tools/list' })) as Reply
    expect(list.result?.tools?.map((t) => t.name)).toEqual(['overview', 'search', 'read', 'list', 'links', 'graph'])
    expect(((await server.handle({ jsonrpc: '2.0', id: 3, method: 'nope' })) as Reply).error?.code).toBe(-32601)
  })

  it('searches, reads notes by name and reads media through their transcript', async () => {
    const server = createServer(root, false)
    expect((await call(server, 'search', { query: 'attention need' })).text).toContain('Media/Lecture.vtt:4: Attention is all you need.')
    expect((await call(server, 'read', { path: 'ideas' })).text).toContain('Watch [[Lecture.mp4#t=2:05]]')
    expect((await call(server, 'read', { path: 'Media/Lecture.mp4' })).text).toContain('Attention is all you need.')
    expect((await call(server, 'list', { tag: 'seed' })).text).toContain('Ideas.md')
    expect((await call(server, 'overview')).text).toContain('#seed (1)')
  })

  it('reports links with their locator and the sentence that mentions the file', async () => {
    const server = createServer(root, false)
    const links = (await call(server, 'links', { path: 'Media/Lecture.mp4' })).text
    expect(links).toContain('- Ideas.md #t=2:05')
    expect(links).toContain('Watch [[Lecture.mp4#t=2:05]] about attention.')
    const graph = JSON.parse((await call(server, 'graph', { around: 'Ideas' })).text) as { nodes: { id: string }[] }
    expect(graph.nodes.map((n) => n.id).sort()).toEqual(['Ideas.md', 'Media/Lecture.mp4'])
    const wider = JSON.parse((await call(server, 'graph', { around: 'Ideas', depth: 2 })).text) as { nodes: { id: string }[] }
    expect(wider.nodes.map((n) => n.id).sort()).toEqual(['Ideas.md', 'Media/Lecture.mp4', 'Media/Lecture.vtt'])
  })

  it('refuses paths outside the vault and unknown files', async () => {
    const server = createServer(root, true)
    expect((await call(server, 'read', { path: '../../etc/passwd' })).isError).toBe(true)
    expect((await call(server, 'create_note', { path: '../escape', content: 'x' })).isError).toBe(true)
  })

  it('writes notes only: no scripts, no hidden folders, no way out through a link', async () => {
    const server = createServer(root, true)
    for (const path of ['run.sh', '.git/hooks/pre-commit', '.obsidian/plugins/x/main.js', '.obsidian/note.md', '.envrc'])
      expect((await call(server, 'create_note', { path, content: 'x' })).isError, path).toBe(true)
    const outside = await mkdtemp(join(tmpdir(), 'sandox-out-'))
    await symlink(outside, join(root, 'Shared'))
    expect((await call(server, 'create_note', { path: 'Shared/x', content: 'x' })).isError).toBe(true)
    expect(await readdir(outside)).toEqual([])
    await rm(outside, { recursive: true })
  })

  it('keeps every addition when an assistant sends several at once', async () => {
    const server = createServer(root, true)
    await Promise.all(['one', 'two', 'three', 'four'].map((text) => call(server, 'append_to_note', { path: 'Ideas', text })))
    expect(await readFile(join(root, 'Ideas.md'), 'utf8')).toContain('one\n\ntwo\n\nthree\n\nfour\n')
  })

  it('writes only when started with --write', async () => {
    expect((await call(createServer(root, false), 'create_note', { path: 'New', content: 'x' })).text).toBe('')
    const server = createServer(root, true)
    expect((await call(server, 'create_note', { path: 'Inbox/New', content: '# New\n' })).text).toBe('Created Inbox/New.md')
    expect((await call(server, 'create_note', { path: 'Inbox/New', content: 'again' })).isError).toBe(true)
    await call(server, 'append_to_note', { path: 'New', text: 'More.' })
    expect(await readFile(join(root, 'Inbox/New.md'), 'utf8')).toBe('# New\n\nMore.\n')
  })
})
