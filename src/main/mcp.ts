import { readFile, realpath, stat } from 'node:fs/promises'
import { dirname, resolve, sep } from 'node:path'
import { createInterface } from 'node:readline'
import { pathToFileURL } from 'node:url'
import { baseName, kindOf, withNoteExt } from '@shared/files'
import { version } from '../../package.json'
import { DocStore } from './docs'
import { History } from './history'
import { isIgnored, VaultIndex } from './indexer'

// A Model Context Protocol server over stdio, so any assistant that speaks MCP can search, read and follow links in a vault.
// Usage: node mcp.js <vault folder> [--write]

interface Tool {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  write?: boolean
  run: (args: Record<string, unknown>) => Promise<string>
}

const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05']
const MAX_READ = 60_000

const str = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback)
const num = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback)

const pdfPages = async (full: string): Promise<string[]> => {
  const pdfjs = (await import('pdfjs-dist/legacy/build/pdf.mjs')) as typeof import('pdfjs-dist')
  const task = pdfjs.getDocument({ data: new Uint8Array(await readFile(full)), useSystemFonts: true, verbosity: 0 })
  const doc = await task.promise
  const pages: string[] = []
  for (let i = 1; i <= doc.numPages; i++) {
    const content = await (await doc.getPage(i)).getTextContent()
    pages.push(content.items.map((item) => ('str' in item ? item.str + (item.hasEOL ? '\n' : ' ') : '')).join('').trim())
  }
  await task.destroy()
  return pages
}

export const createServer = (root: string, allowWrite: boolean): { tools: Tool[]; handle: (message: unknown) => Promise<unknown> } => {
  const index = new VaultIndex(resolve(root))

  const inVault = (rel: string): string => {
    const full = resolve(index.root, rel)
    if (full !== index.root && !full.startsWith(index.root + sep)) throw new Error('Path escapes the vault: ' + rel)
    return full
  }

  const docs = new DocStore(inVault, new History(index.root))

  // NOTE: what an assistant writes may come from a page it was told to read. It may only make notes: never a script or a setting that another program would run, and never through a shortcut that leads out of the vault.
  const safeToWrite = async (path: string): Promise<void> => {
    if (kindOf(path) !== 'markdown') throw new Error('Only Markdown notes (.md) can be written')
    if (path.split('/').some(isIgnored)) throw new Error('Hidden folders cannot be written to')
    const home = await realpath(index.root)
    for (let dir = dirname(inVault(path)); dir.startsWith(index.root); dir = dirname(dir)) {
      const real = await realpath(dir).catch(() => null)
      if (real === null) continue
      if (real !== home && !real.startsWith(home + sep)) throw new Error('Path escapes the vault: ' + path)
      return
    }
  }

  const locate = (name: string): string => {
    const clean = name.trim().replace(/^\/+/, '')
    const path = index.has(clean) ? clean : index.resolve(clean)
    if (path === null) throw new Error('No file matches "' + name + '". Use search or list to find the right path.')
    return path
  }

  const slice = (text: string, offset: number, limit: number): string => {
    const part = text.slice(offset, offset + limit)
    const rest = text.length - offset - part.length
    return rest > 0 ? part + '\n\n[' + rest + ' more characters. Call read again with offset=' + (offset + part.length) + ']' : part
  }

  const describe = (path: string): string => {
    const note = index.note(path)
    return note === null ? path + '  (' + kindOf(path) + ')' : path + '  — ' + note.title + (note.tags.length > 0 ? '  #' + note.tags.join(' #') : '')
  }

  const all: Tool[] = [
    {
      name: 'overview',
      description: 'Summary of the vault: how many files of each kind, the most used tags and the most recently changed notes. Start here.',
      inputSchema: { type: 'object', properties: {} },
      run: async () => {
        const meta = index.meta()
        const kinds = new Map<string, number>()
        for (const m of meta) kinds.set(kindOf(m.path), (kinds.get(kindOf(m.path)) ?? 0) + 1)
        const tags = new Map<string, number>()
        for (const n of index.notes()) for (const t of n.tags) tags.set(t, (tags.get(t) ?? 0) + 1)
        const recent = meta.filter((m) => kindOf(m.path) === 'markdown').sort((a, b) => b.mtime - a.mtime).slice(0, 15)
        const { edges, unresolved } = index.edges()
        return [
          'Vault: ' + baseName(index.root),
          'Files: ' + meta.length + ' (' + [...kinds.entries()].sort((a, b) => b[1] - a[1]).map(([k, c]) => c + ' ' + k).join(', ') + ')',
          'Links: ' + edges.length + ' resolved, ' + unresolved.length + ' pointing at notes that do not exist yet',
          'Tags: ' + ([...tags.entries()].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([t, c]) => '#' + t + ' (' + c + ')').join(', ') || 'none'),
          'Recently changed notes:',
          ...recent.map((m) => '- ' + describe(m.path))
        ].join('\n')
      }
    },
    {
      name: 'search',
      description: 'Full-text search across notes, transcripts, code, data files and the PDFs the app has read, best match first. A file must contain every word. Use "quotes" for an exact phrase, -word to exclude, #tag for a tag, path:folder and type:pdf (or note, video, audio, csv…) to narrow. Returns path, line number (or page) and the matching line.',
      inputSchema: { type: 'object', properties: { query: { type: 'string' }, limit: { type: 'number', description: 'Maximum hits, default 40' } }, required: ['query'] },
      run: async (args) => {
        const query = str(args.query).trim()
        const limit = Math.min(200, Math.max(1, num(args.limit, 40)))
        const words = query.split(/\s+/).filter((w) => w !== '')
        const hits = index.search(query, limit)
        const names = index.files.filter((f) => words.every((w) => f.toLowerCase().includes(w.toLowerCase()))).slice(0, 10)
        if (hits.length === 0 && names.length === 0) return 'No matches for "' + query + '".'
        return [
          ...(names.length > 0 ? ['Files whose name matches:', ...names.map((f) => '- ' + describe(f)), ''] : []),
          ...(hits.length > 0 ? ['Matching lines:', ...hits.map((h) => h.path + (h.page === undefined ? ':' + h.line : '#page=' + h.page) + ': ' + h.text)] : [])
        ].join('\n')
      }
    },
    {
      name: 'read',
      description: 'Read a file by path or by note name. Notes, text, code and data return their text. A PDF returns its text page by page (pass page to read one page). A video or audio file returns its subtitle transcript when a .srt or .vtt sits next to it. A Word document returns its text.',
      inputSchema: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Vault-relative path, or just a note name such as "Ideas"' },
          page: { type: 'number', description: 'For PDFs: a single page number' },
          offset: { type: 'number', description: 'Character offset to continue a long file' }
        },
        required: ['path']
      },
      run: async (args) => {
        const path = locate(str(args.path))
        const kind = kindOf(path)
        const offset = Math.max(0, num(args.offset, 0))
        const head = '# ' + path + '\n\n'
        if (kind === 'pdf') {
          const pages = index.pdfPages(path) ?? (await pdfPages(inVault(path)))
          const page = num(args.page, 0)
          if (page > 0) return head + 'Page ' + page + ' of ' + pages.length + '\n\n' + (pages[page - 1] ?? 'There is no such page.')
          return head + slice(pages.map((p, i) => '--- page ' + (i + 1) + ' ---\n' + p).join('\n\n'), offset, MAX_READ)
        }
        if (kind === 'video' || kind === 'audio') {
          const transcript = index.transcriptOf(path)
          if (transcript === null) return head + 'This is a ' + kind + ' file with no transcript. Put a .srt or .vtt file with the same name next to it to make it readable.'
          return head + 'Transcript from ' + transcript + '\n\n' + slice(index.text(transcript) ?? (await readFile(inVault(transcript), 'utf8')), offset, MAX_READ)
        }
        if (kind === 'docx') {
          const mammoth = (await import('mammoth')).default
          return head + slice((await mammoth.extractRawText({ path: inVault(path) })).value, offset, MAX_READ)
        }
        if (kind === 'image' || kind === 'other') return head + 'This is a ' + kind + ' file (' + (await stat(inVault(path))).size + ' bytes) and has no text to read.'
        return head + slice(index.text(path) ?? (await readFile(inVault(path), 'utf8')), offset, MAX_READ)
      }
    },
    {
      name: 'list',
      description: 'List files, optionally limited to a folder, a kind (markdown, pdf, video, audio, image, csv, json, code, tex, docx) or a tag.',
      inputSchema: { type: 'object', properties: { folder: { type: 'string' }, kind: { type: 'string' }, tag: { type: 'string' }, limit: { type: 'number', description: 'Default 200' } } },
      run: async (args) => {
        const folder = str(args.folder).replace(/^\/+|\/+$/g, '')
        const kind = str(args.kind).toLowerCase()
        const tag = str(args.tag).replace(/^#/, '').toLowerCase()
        const limit = Math.min(1000, Math.max(1, num(args.limit, 200)))
        const found = index.files.filter(
          (f) =>
            (folder === '' || f.startsWith(folder + '/')) &&
            (kind === '' || kindOf(f) === kind) &&
            (tag === '' || (index.note(f)?.tags ?? []).some((t) => t.toLowerCase() === tag))
        )
        if (found.length === 0) return 'Nothing matches.'
        return [found.length + ' file' + (found.length === 1 ? '' : 's') + (found.length > limit ? ', showing the first ' + limit : '') + ':', ...found.slice(0, limit).map((f) => '- ' + describe(f))].join('\n')
      }
    },
    {
      name: 'links',
      description: 'The neighbourhood of one file in the knowledge graph: what it links to (with the page, time or heading it points at), what links to it (with the sentence that mentions it), its transcript, and links to notes that do not exist yet.',
      inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
      run: async (args) => {
        const path = locate(str(args.path))
        const { edges, unresolved } = index.edges()
        const out = edges.filter((e) => e.source === path)
        const back = edges.filter((e) => e.target === path)
        const mention = (source: string): string => {
          const names = [baseName(path), baseName(path).replace(/\.[^.]+$/, '')].map((n) => n.toLowerCase())
          const line = (index.text(source) ?? '').split('\n').find((l) => (l.includes('[[') || l.includes('](')) && names.some((n) => l.toLowerCase().includes(n)))
          return line === undefined ? '' : '  “' + line.trim().slice(0, 200) + '”'
        }
        const missing = unresolved.filter((u) => u.source === path)
        return [
          '# ' + describe(path),
          '',
          'Links to (' + out.length + '):',
          ...out.map((e) => '- ' + e.target + (e.locator === null ? '' : ' #' + e.locator) + (e.type === 'link' ? '' : '  [' + e.type + ']')),
          '',
          'Linked from (' + back.length + '):',
          ...back.map((e) => '- ' + e.source + (e.locator === null ? '' : ' #' + e.locator) + (e.type === 'link' ? '' : '  [' + e.type + ']') + mention(e.source)),
          ...(missing.length > 0 ? ['', 'Mentions notes that do not exist yet: ' + missing.map((u) => u.target).join(', ')] : [])
        ].join('\n')
      }
    },
    {
      name: 'graph',
      description: 'The knowledge graph as JSON: every file as a node (kind, title, tags, aliases) and every link, embed and transcript as a typed edge with its locator. Pass around to get only the files within a few hops of one file.',
      inputSchema: { type: 'object', properties: { around: { type: 'string', description: 'A path or note name to centre on' }, depth: { type: 'number', description: 'Hops from the centre, default 1' } } },
      run: async (args) => {
        const graph = index.graph()
        if (str(args.around) === '') return JSON.stringify({ ...graph, nodes: graph.nodes.filter((n) => n.kind === 'markdown' || graph.edges.some((e) => e.source === n.id || e.target === n.id)) })
        const keep = new Set([locate(str(args.around))])
        for (let hop = 0; hop < Math.min(4, Math.max(1, num(args.depth, 1))); hop++) {
          for (const e of graph.edges.filter((edge) => keep.has(edge.source) || keep.has(edge.target))) {
            keep.add(e.source)
            keep.add(e.target)
          }
        }
        return JSON.stringify({
          ...graph,
          nodes: graph.nodes.filter((n) => keep.has(n.id)),
          edges: graph.edges.filter((e) => keep.has(e.source) && keep.has(e.target)),
          unresolved: graph.unresolved.filter((u) => keep.has(u.source))
        })
      }
    },
    {
      name: 'create_note',
      description: 'Create a new Markdown note. Fails when the file already exists. Use [[wikilinks]] to connect it to other notes.',
      write: true,
      inputSchema: { type: 'object', properties: { path: { type: 'string', description: 'Vault-relative path; .md is added when missing' }, content: { type: 'string' } }, required: ['path', 'content'] },
      run: async (args) => {
        const given = str(args.path).trim().replace(/^\/+/, '')
        if (given === '') throw new Error('A path is required')
        const path = withNoteExt(given)
        inVault(path)
        await safeToWrite(path)
        if (!(await docs.create(path, str(args.content)))) throw new Error(path + ' already exists. Use append_to_note to add to it.')
        return 'Created ' + path
      }
    },
    {
      name: 'append_to_note',
      description: 'Add text to the end of an existing note. Nothing already in the note is changed.',
      write: true,
      inputSchema: { type: 'object', properties: { path: { type: 'string' }, text: { type: 'string' } }, required: ['path', 'text'] },
      run: async (args) => {
        const path = locate(str(args.path))
        if (kindOf(path) !== 'markdown') throw new Error('Only Markdown notes can be appended to')
        await safeToWrite(path)
        await docs.update(path, (current) => current.replace(/\n+$/, '') + '\n\n' + str(args.text).trim() + '\n')
        return 'Appended to ' + path
      }
    }
  ]
  const tools = all.filter((t) => allowWrite || t.write !== true)

  const handle = async (message: unknown): Promise<unknown> => {
    const { id, method, params } = message as { id?: number | string; method?: string; params?: Record<string, unknown> }
    const reply = (result: unknown): unknown => ({ jsonrpc: '2.0', id, result })
    if (method === 'initialize') {
      const wanted = str(params?.protocolVersion)
      return reply({
        protocolVersion: PROTOCOLS.includes(wanted) ? wanted : PROTOCOLS[0],
        capabilities: { tools: {} },
        serverInfo: { name: 'sandox', version },
        instructions: 'This is a personal knowledge vault of notes, PDFs, video and audio. Call overview first, search to find things, read to open them, and links to follow connections. Cite files by path, with #page=N for PDFs and #t=MM:SS for media.'
      })
    }
    if (id === undefined) return null
    if (method === 'ping') return reply({})
    if (method === 'tools/list') return reply({ tools: tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) })
    if (method === 'tools/call') {
      const tool = tools.find((t) => t.name === params?.name)
      if (tool === undefined) return { jsonrpc: '2.0', id, error: { code: -32602, message: 'Unknown tool: ' + str(params?.name) } }
      try {
        await index.refresh()
        return reply({ content: [{ type: 'text', text: await tool.run((params?.arguments ?? {}) as Record<string, unknown>) }] })
      } catch (err) {
        return reply({ content: [{ type: 'text', text: (err as Error).message }], isError: true })
      }
    }
    return { jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found: ' + str(method) } }
  }

  return { tools, handle }
}

const main = async (): Promise<void> => {
  const args = process.argv.slice(2).filter((a) => !a.startsWith('--'))
  const root = args[args.length - 1]
  if (root === undefined || !(await stat(root).then((s) => s.isDirectory(), () => false))) {
    process.stderr.write('Usage: mcp.js <vault folder> [--write]\n')
    process.exit(1)
  }
  const server = createServer(root, process.argv.includes('--write'))
  const lines = createInterface({ input: process.stdin })
  const pending = new Set<Promise<void>>()
  lines.on('line', (line) => {
    if (line.trim() === '') return
    let message: unknown
    try {
      message = JSON.parse(line)
    } catch {
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }) + '\n')
      return
    }
    const job = server.handle(message).then((response) => {
      if (response !== null) process.stdout.write(JSON.stringify(response) + '\n')
    })
    pending.add(job)
    void job.finally(() => pending.delete(job))
  })
  // NOTE: the client may close its end right after sending, so answers still being worked on are finished before exiting
  lines.on('close', () => void Promise.allSettled([...pending]).then(() => process.exit(0)))
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) void main()
