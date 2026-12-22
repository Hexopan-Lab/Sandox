import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DocStore } from '../src/main/docs'
import { History } from '../src/main/history'

describe('DocStore', () => {
  let root = ''
  let history: History
  let docs: DocStore
  const disk = (rel: string): Promise<string> => readFile(join(root, rel), 'utf8')

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'sandox-docs-'))
    history = new History(root)
    docs = new DocStore((rel) => join(root, rel), history)
    await writeFile(join(root, 'Note.md'), 'one')
  })
  afterEach(() => rm(root, { recursive: true, force: true }))

  it('keeps an outside change beside the note instead of overwriting it, even after that change was looked at', async () => {
    const { version } = await docs.read('Note.md')
    await writeFile(join(root, 'Note.md'), 'from another app')
    await docs.read('Note.md')
    const result = await docs.write('Note.md', 'mine', version)
    expect(result.conflict).toBe('Note (conflicted copy).md')
    expect(await disk('Note.md')).toBe('mine')
    expect(await disk('Note (conflicted copy).md')).toBe('from another app')
  })

  it('makes no copy when nobody else changed the file', async () => {
    let { version } = await docs.read('Note.md')
    for (const text of ['a', 'ab', 'abc']) {
      const result = await docs.write('Note.md', text, version)
      expect(result.conflict).toBeNull()
      version = result.version
    }
    expect((await readdir(root)).filter((f) => f.endsWith('.md'))).toEqual(['Note.md'])
  })

  it('lands overlapping saves in the order they were made', async () => {
    await Promise.all(Array.from({ length: 30 }, (_v, i) => docs.write('Note.md', 'x'.repeat(i + 1))))
    expect(await disk('Note.md')).toBe('x'.repeat(30))
    expect((await readdir(root)).filter((f) => f.includes('.tmp'))).toEqual([])
  })

  it('never replaces a file when asked to create one', async () => {
    expect(await docs.create('Note.md', 'new')).toBe(false)
    expect(await disk('Note.md')).toBe('one')
    expect(await docs.create('Sub/New.md', 'new')).toBe(true)
  })

  it('opens text that is not UTF-8 read-only and refuses to write it back', async () => {
    const bytes = Buffer.from([0x63, 0x61, 0x66, 0xe9])
    await writeFile(join(root, 'old.txt'), bytes)
    expect(await docs.read('old.txt')).toMatchObject({ content: 'caf\xe9', readOnly: true })
    await expect(docs.write('old.txt', 'cafe')).rejects.toThrow('not UTF-8')
    expect(await readFile(join(root, 'old.txt'))).toEqual(bytes)
  })

  it('tells its own writes from others by content', async () => {
    await docs.write('Note.md', 'mine')
    expect(await docs.isOwn('Note.md')).toBe(true)
    await writeFile(join(root, 'Note.md'), 'theirs, a moment later')
    expect(await docs.isOwn('Note.md')).toBe(false)
    await writeFile(join(root, 'Note.md'), 'mine')
    expect(await docs.isOwn('Note.md')).toBe(false)
  })

  it('keeps both of two updates that arrive together', async () => {
    await Promise.all(['A', 'B', 'C'].map((t) => docs.update('Note.md', (text) => text + t)))
    expect(await disk('Note.md')).toBe('oneABC')
  })

  it('keeps the text from before the first edit, and lets it follow a rename', async () => {
    await docs.write('Note.md', 'two')
    await docs.write('Note.md', 'three')
    const list = await history.list('Note.md')
    expect(list).toHaveLength(1)
    expect(await history.read('Note.md', list[0]?.at ?? 0)).toBe('one')
    await docs.write('Note.md', 'four', undefined, true)
    expect(await history.list('Note.md')).toHaveLength(2)
    await history.move('Note.md', 'Renamed.md')
    expect(await history.list('Note.md')).toHaveLength(0)
    expect(await history.list('Renamed.md')).toHaveLength(2)
  })

  it('still saves when the history folder cannot be written', async () => {
    await mkdir(join(root, '.sandox'))
    await writeFile(join(root, '.sandox/history'), 'in the way')
    await docs.write('Note.md', 'two')
    expect(await disk('Note.md')).toBe('two')
  })
})
