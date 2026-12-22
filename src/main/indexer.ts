import { createHash, randomUUID } from 'node:crypto'
import { chmod, mkdir, readdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import yaml from 'js-yaml'
import { baseName, dirName, extOf, formatTime, kindOf, relativePath, resolveLink, safeDecode, setAliases, stem, transcriptFor } from '@shared/files'
import { fencedLines, TASK_LINE } from '@shared/tasks'
import type { FileMeta, GraphEdge, LinkRef, Mention, NoteIndexEntry, Passage, SearchHit, TaskItem, TreeNode, VaultGraph } from '@shared/types'
import { fold, matchesFile, parseQuery, queryWords } from './query'

const IGNORED = new Set(['.git', '.obsidian', '.trash', '.DS_Store', 'node_modules', '.sandox'])
const TEXT = new Set([
  'md', 'markdown', 'mdx', 'txt', 'json', 'jsonc', 'canvas', 'yaml', 'yml', 'csv', 'tsv', 'toml', 'ini', 'xml', 'html', 'css', 'js', 'ts', 'tsx', 'jsx',
  'py', 'go', 'rs', 'sh', 'sql', 'org', 'rst', 'tex', 'bib', 'sty', 'cls', 'srt', 'vtt', 'log'
])
const MAX_TEXT_BYTES = 2 * 1024 * 1024
const READ_POOL = 24

export const isIgnored = (name: string): boolean => IGNORED.has(name) || name.startsWith('.')

const FRONTMATTER = /^\u{feff}?---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/u
const INLINE_CODE = /`[^`\n]*`/g
const WIKILINK = /(!?)\[\[([^\]|#^\n]+)([#^][^\]|\n]*)?(\|[^\]\n]*)?\]\]/g
const MDLINK = /(!?)\[([^\]\n]*)\]\(([^)\s#]+)(#[^)\s]*)?\)/g
const TAG = /(?:^|\s)#([\p{L}\p{N}_/-]*[\p{L}_/-][\p{L}\p{N}_/-]*)/gu
const SCHEME = /^[a-z][a-z0-9+.-]*:/i

const tasksOf = (lines: string[], fenced: boolean[]): TaskItem[] =>
  lines.flatMap((line, i): TaskItem[] => {
    const m = fenced[i] === true ? null : TASK_LINE.exec(line.replace(/\r$/, ''))
    const text = (m?.[4] ?? '').trim()
    return m === null || text === '' ? [] : [{ line: i, text, done: m[2] !== ' ' }]
  })

const listOf = (value: unknown): string[] =>
  (Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[,\n]+/) : [])
    .filter((v): v is string | number => typeof v === 'string' || typeof v === 'number')
    .map((v) => String(v).trim())
    .filter((v) => v !== '')

const frontmatterOf = (src: string): { data: Record<string, unknown>; body: string } => {
  const m = FRONTMATTER.exec(src)
  if (m === null) return { data: {}, body: src }
  try {
    const parsed = yaml.load(m[1] ?? '')
    return { data: parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {}, body: src.slice(m[0].length) }
  } catch {
    return { data: {}, body: src.slice(m[0].length) }
  }
}

export const parseNote = (path: string, src: string): NoteIndexEntry => {
  const { data, body } = frontmatterOf(src)
  const lines = src.split('\n')
  const fenced = fencedLines(lines)
  const linkable = lines.map((l, i) => (fenced[i] === true ? '' : l.replace(INLINE_CODE, ' '))).join('\n')
  const prose = body === src ? linkable : linkable.split('\n').slice(src.slice(0, src.length - body.length).split('\n').length - 1).join('\n')
  const refs: LinkRef[] = []
  const seen = new Set<string>()
  const add = (target: string, fragment: string | null, embed: boolean): void => {
    const key = target + '#' + (fragment ?? '') + (embed ? '!' : '')
    if (target === '' || seen.has(key)) return
    seen.add(key)
    refs.push({ target, fragment, embed })
  }
  for (const m of linkable.matchAll(WIKILINK)) add((m[2] ?? '').trim(), m[3] === undefined ? null : m[3].slice(1).trim(), m[1] === '!')
  for (const m of linkable.matchAll(MDLINK)) {
    const href = m[3] ?? ''
    if (SCHEME.test(href) || !/\.[a-z0-9]+$/i.test(href)) continue
    add(safeDecode(href), m[4] === undefined ? null : safeDecode(m[4].slice(1)), m[1] === '!')
  }
  const inline = [...prose.matchAll(TAG)].map((m) => m[1] ?? '')
  const declared = [...listOf(data.tags), ...listOf(data.tag)].flatMap((t) => t.split(/\s+/)).map((t) => t.replace(/^#/, ''))
  const heading = /^#\s+(.+?)\s*#*$/m.exec(prose)
  return {
    path,
    title: typeof data.title === 'string' && data.title.trim() !== '' ? data.title.trim() : (heading?.[1] ?? stem(path)),
    links: [...new Set(refs.map((r) => r.target))],
    refs,
    tags: [...new Set([...declared, ...inline].filter((t) => t !== ''))],
    aliases: [...new Set([...listOf(data.aliases), ...listOf(data.alias)])],
    tasks: tasksOf(lines, fenced)
  }
}

export const atomicWrite = async (full: string, content: string): Promise<void> => {
  const tmp = join(dirname(full), '.' + basename(full) + '.' + randomUUID().slice(0, 8) + '.tmp')
  try {
    await writeFile(tmp, content, 'utf8')
    const mode = await stat(full).then((s) => s.mode, () => null)
    if (mode !== null) await chmod(tmp, mode).catch(() => undefined)
    await rename(tmp, full)
  } catch (err) {
    await unlink(tmp).catch(() => undefined)
    // NOTE: Windows refuses to rename over a file another program holds open, so the write falls back to writing in place
    if ((err as NodeJS.ErrnoException).code !== 'EPERM' && (err as NodeJS.ErrnoException).code !== 'EBUSY') throw err
    await writeFile(full, content, 'utf8')
  }
}

const linkText = (written: string, oldPath: string, newPath: string, newFiles: readonly string[], from: string): string => {
  const keepExt = written.toLowerCase().endsWith(baseName(oldPath).toLowerCase()) || extOf(newPath) !== 'md'
  const name = keepExt ? baseName(newPath) : stem(newPath)
  const full = dirName(newPath) === '' ? name : dirName(newPath) + '/' + name
  // NOTE: a bare name is only used while it leads to this very file; with two files of the same name the link needs the folder
  return [written.includes('/') ? full : name, full, newPath].find((text) => resolveLink(text, newFiles, from) === newPath) ?? newPath
}

const strictJoin = (from: string, href: string): string | null => {
  const out = dirName(from).split('/').filter((p) => p !== '')
  for (const part of href.split('/')) {
    if (part === '..') {
      if (out.length === 0) return null
      out.pop()
    } else if (part !== '.' && part !== '') out.push(part)
  }
  return out.join('/')
}

// Rewrites only the links that would stop pointing at the same file once the move has happened.
export const rewriteLinks = (src: string, oldNote: string, newNote: string, moves: Map<string, string>, oldFiles: readonly string[], newFiles: readonly string[]): string => {
  const lines = src.split('\n')
  const fenced = fencedLines(lines)
  return lines
    .map((line, i) => {
      if (fenced[i] === true || (!line.includes('[[') && !line.includes(']('))) return line
      // NOTE: inline code is lifted out first, because a link written as an example must stay as it was typed
      const code: string[] = []
      return line
        .replace(INLINE_CODE, (all) => '\x00' + (code.push(all) - 1) + '\x00')
        .replace(WIKILINK, (all, bang: string, target: string, fragment: string | undefined, alias: string | undefined) => {
          const written = target.trim()
          const old = resolveLink(written, oldFiles, oldNote)
          if (old === null) return all
          const want = moves.get(old) ?? old
          if (resolveLink(written, newFiles, newNote) === want) return all
          return bang + '[[' + linkText(written, old, want, newFiles, newNote) + (fragment ?? '') + (alias ?? '') + ']]'
        })
        .replace(MDLINK, (all, bang: string, label: string, href: string, fragment: string | undefined) => {
          if (SCHEME.test(href)) return all
          const written = safeDecode(href)
          const old = resolveLink(written, oldFiles, oldNote)
          if (old === null) return all
          const want = moves.get(old) ?? old
          if (want === old && newNote === oldNote) return all
          // NOTE: a Markdown link is a real relative path for every other editor, so it is held to that stricter reading here
          if (strictJoin(newNote, written)?.toLowerCase() === want.toLowerCase()) return all
          return bang + '[' + label + '](' + relativePath(newNote, want).split('/').map(encodeURIComponent).join('/') + (fragment ?? '') + ')'
        })
        .replace(/\x00(\d+)\x00/g, (_all, n: string) => code[Number(n)] ?? '')
    })
    .join('\n')
}

interface Entry {
  size: number
  mtime: number
  created: number
  text: string | null
  folded: string | null
  note: NoteIndexEntry | null
}

interface PdfText {
  size: number
  mtime: number
  pages: string[]
}

const PDF_CACHE = '.sandox/pdf'

// Keeps the first matching word in view when a long line has to be cut.
const excerpt = (line: string, words: string[]): string => {
  if (line.length <= 240) return line
  const low = fold(line)
  const at = Math.min(...words.map((w) => low.indexOf(w)).filter((i) => i >= 0))
  const start = Number.isFinite(at) && at > 160 ? at - 60 : 0
  return (start > 0 ? '…' : '') + line.slice(start, start + 238)
}

const spread = <T>(items: T[], count: number): T[] =>
  items.length <= count ? items : Array.from({ length: count }, (_v, i) => items[Math.floor((i * items.length) / count)] as T)

export class VaultIndex {
  readonly root: string
  files: string[] = []
  tree: TreeNode[] = []
  private entries = new Map<string, Entry>()
  private pdfs: Map<string, PdfText> | null = null
  private queue: Promise<void> = Promise.resolve()

  constructor(root: string) {
    this.root = root
  }

  // Re-reads one file after the app wrote it, so saving a note does not mean walking the whole vault. False when the file is new and a full scan is needed.
  async touch(path: string): Promise<boolean> {
    const run = this.queue.then(async () => {
      if (!this.entries.has(path)) return false
      const full = join(this.root, path)
      const info = await stat(full).catch(() => null)
      if (info === null) return false
      const before = this.entries.get(path)?.note?.aliases.join('\n') ?? ''
      const text = TEXT.has(extOf(path)) && info.size <= MAX_TEXT_BYTES ? await readFile(full, 'utf8').catch(() => null) : null
      const note = text !== null && kindOf(path) === 'markdown' ? parseNote(path, text) : null
      this.entries.set(path, { size: info.size, mtime: info.mtimeMs, created: info.birthtimeMs, text, folded: null, note })
      if ((note?.aliases.join('\n') ?? '') !== before) setAliases(this.files, this.aliases())
      return true
    })
    this.queue = run.then(() => undefined, () => undefined)
    return run
  }

  // Walks the folder and re-reads only the files whose size or modified time changed since the last scan.
  refresh(): Promise<void> {
    const run = this.queue.then(() => this.scan())
    this.queue = run.catch(() => undefined)
    return run
  }

  private async walk(dir: string, rel: string, found: Map<string, Entry>): Promise<TreeNode[]> {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
    const nodes = await Promise.all(
      entries
        .filter((e) => !isIgnored(e.name) && (e.isDirectory() || e.isFile()))
        .map(async (e): Promise<TreeNode | null> => {
          const path = rel === '' ? e.name : rel + '/' + e.name
          if (e.isDirectory()) return { name: e.name, path, type: 'dir', children: await this.walk(join(dir, e.name), path, found) }
          const info = await stat(join(dir, e.name)).catch(() => null)
          if (info === null) return null
          found.set(path, { size: info.size, mtime: info.mtimeMs, created: info.birthtimeMs, text: null, folded: null, note: null })
          return { name: e.name, path, type: 'file' }
        })
    )
    return nodes
      .filter((n): n is TreeNode => n !== null)
      .sort((a, b) => (a.type !== b.type ? (a.type === 'dir' ? -1 : 1) : a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })))
  }

  private async scan(): Promise<void> {
    const found = new Map<string, Entry>()
    const tree = await this.walk(this.root, '', found)
    const todo: string[] = []
    for (const [path, entry] of found) {
      const known = this.entries.get(path)
      if (known !== undefined && known.mtime === entry.mtime && known.size === entry.size) {
        entry.text = known.text
        entry.folded = known.folded
        entry.note = known.note
      } else if (TEXT.has(extOf(path)) && entry.size <= MAX_TEXT_BYTES) todo.push(path)
    }
    const worker = async (): Promise<void> => {
      for (let path = todo.pop(); path !== undefined; path = todo.pop()) {
        const entry = found.get(path)
        if (entry === undefined) continue
        const text = await readFile(join(this.root, path), 'utf8').catch(() => null)
        entry.text = text
        entry.note = text !== null && kindOf(path) === 'markdown' ? parseNote(path, text) : null
      }
    }
    await Promise.all(Array.from({ length: READ_POOL }, worker))
    if (this.pdfs === null) this.pdfs = await this.loadPdfs()
    const flatten = (nodes: TreeNode[]): string[] => nodes.flatMap((n) => (n.type === 'file' ? [n.path] : flatten(n.children ?? [])))
    this.entries = found
    this.tree = tree
    this.files = flatten(tree)
    setAliases(this.files, this.aliases())
  }

  private aliases(rename: (path: string) => string = (p) => p): Record<string, string> {
    const out: Record<string, string> = {}
    for (const [path, entry] of this.entries) for (const alias of entry.note?.aliases ?? []) out[alias.toLowerCase()] ??= rename(path)
    return out
  }

  notes(): NoteIndexEntry[] {
    return this.files.map((f) => this.entries.get(f)?.note).filter((n): n is NoteIndexEntry => n != null)
  }

  meta(): FileMeta[] {
    return this.files.map((path) => {
      const e = this.entries.get(path) as Entry
      return { path, size: e.size, mtime: e.mtime, created: e.created }
    })
  }

  metaOf(path: string): FileMeta | null {
    const e = this.entries.get(path)
    return e === undefined ? null : { path, size: e.size, mtime: e.mtime, created: e.created }
  }

  has(path: string): boolean {
    return this.entries.has(path)
  }

  text(path: string): string | null {
    return this.entries.get(path)?.text ?? null
  }

  note(path: string): NoteIndexEntry | null {
    return this.entries.get(path)?.note ?? null
  }

  resolve(target: string, from = ''): string | null {
    return resolveLink(target, this.files, from)
  }

  transcriptOf(path: string): string | null {
    return transcriptFor(path, this.files)
  }

  private async loadPdfs(): Promise<Map<string, PdfText>> {
    const out = new Map<string, PdfText>()
    const dir = join(this.root, PDF_CACHE)
    for (const name of await readdir(dir).catch(() => [])) {
      try {
        const { path, size, mtime, pages } = JSON.parse(await readFile(join(dir, name), 'utf8')) as PdfText & { path: string }
        if (typeof path === 'string' && Array.isArray(pages)) out.set(path, { size, mtime, pages: pages.map(String) })
      } catch {
        continue
      }
    }
    return out
  }

  // The text of a PDF, page by page, when it has been read since the file last changed.
  pdfPages(path: string): string[] | null {
    const known = this.pdfs?.get(path)
    const entry = this.entries.get(path)
    return known !== undefined && entry !== undefined && known.size === entry.size && known.mtime === entry.mtime ? known.pages : null
  }

  async keepPdfPages(path: string, pages: string[]): Promise<void> {
    const entry = this.entries.get(path)
    if (entry === undefined || kindOf(path) !== 'pdf') return
    const record: PdfText = { size: entry.size, mtime: entry.mtime, pages }
    this.pdfs?.set(path, record)
    entry.folded = null
    const dir = join(this.root, PDF_CACHE)
    await mkdir(dir, { recursive: true })
    await atomicWrite(join(dir, createHash('sha1').update(path).digest('hex').slice(0, 20) + '.json'), JSON.stringify({ path, ...record }))
  }

  unreadPdfs(): string[] {
    return this.files.filter((f) => kindOf(f) === 'pdf' && this.pdfPages(f) === null)
  }

  // Every searchable stretch of text in a file. A PDF has one per page, everything else a single one.
  private bodies(path: string): { text: string; page?: number }[] {
    const pages = kindOf(path) === 'pdf' ? this.pdfPages(path) : null
    if (pages !== null) return pages.map((text, i) => ({ text, page: i + 1 }))
    const text = this.entries.get(path)?.text ?? null
    return text === null ? [] : [{ text }]
  }

  private folded(path: string): string {
    const entry = this.entries.get(path)
    if (entry === undefined) return ''
    entry.folded ??= fold(this.bodies(path).map((b) => b.text).join('\n'))
    return entry.folded
  }

  // Finds files that contain every word of the query, best match first, with the lines that matched.
  search(query: string, limit = 200): SearchHit[] {
    const q = parseQuery(query)
    if (q === null) return []
    const now = Date.now()
    const found: { path: string; score: number; hits: SearchHit[] }[] = []
    for (const path of this.files) {
      const entry = this.entries.get(path) as Entry
      const tags = entry.note?.tags ?? []
      const name = fold(path)
      const body = this.folded(path)
      if (!matchesFile(q, { name, body, tags: tags.map(fold), kind: kindOf(path) })) continue
      const title = fold(entry.note?.title ?? stem(path))
      const words = q.words
      let score = 0
      const hits: (SearchHit & { rank: number })[] = []
      if (words.length > 0) {
        const phrase = words.join(' ')
        for (const { text, page } of this.bodies(path)) {
          const lines = text.split('\n')
          for (let i = 0; i < lines.length && hits.length < 200; i++) {
            const line = lines[i] as string
            if (line.trim() === '') continue
            const low = fold(line)
            const count = words.filter((w) => low.includes(w)).length
            if (count === 0) continue
            const rank = count / words.length + (words.length > 1 && low.includes(phrase) ? 1 : 0) + (/^#{1,6}\s/.test(line) ? 0.4 : 0)
            hits.push({ path, line: i + 1, text: excerpt(line.trim(), words), rank, ...(page === undefined ? {} : { page }) })
          }
        }
        score += (title === phrase ? 12 : 0) + words.filter((w) => title.includes(w)).length * 3 + words.filter((w) => name.includes(w)).length
        score += Math.max(0, ...hits.map((h) => h.rank)) * 3 + Math.log2(1 + hits.length) * 0.6
      } else if (q.tags.length > 0) {
        const lines = (entry.text ?? '').split('\n')
        lines.forEach((line, i) => {
          if (hits.length < 20 && q.tags.some((t) => fold(line).includes('#' + t))) hits.push({ path, line: i + 1, text: line.trim().slice(0, 240), rank: 1 })
        })
        if (hits.length === 0) hits.push({ path, line: 1, text: 'tags: ' + tags.join(', '), rank: 1 })
      } else hits.push({ path, line: 1, text: entry.note?.title ?? baseName(path), rank: 1 })
      score += 1 / (1 + (now - entry.mtime) / 2_592_000_000)
      const best = hits.sort((x, y) => y.rank - x.rank || (x.page ?? 0) - (y.page ?? 0) || x.line - y.line).slice(0, 12)
      if (best.length > 0) found.push({ path, score, hits: best.map(({ rank: _rank, ...hit }) => hit) })
    }
    // NOTE: when many files match, each shows fewer lines, so a common word does not fill the whole list from a handful of files
    const each = Math.max(2, Math.floor(limit / Math.max(1, found.length)))
    return found.sort((x, y) => y.score - x.score || x.path.localeCompare(y.path)).flatMap((f) => f.hits.slice(0, each)).slice(0, limit)
  }

  // The stretches of text that best answer a question, for an assistant to read. Unlike search, a passage does not need to contain every word.
  passages(question: string, limit = 8, only?: string): Passage[] {
    const words = queryWords(question)
    const chunks: { path: string; locator: string | null; text: string; low: string }[] = []
    for (const path of only === undefined ? this.files : [only]) {
      const kind = kindOf(path)
      if (kind === 'code' || kind === 'json' || /\.(srt|vtt)$/i.test(path)) continue
      for (const part of this.chunksOf(path)) chunks.push({ ...part, low: fold(part.text) })
    }
    if (chunks.length === 0) return []
    const plain = (list: typeof chunks): Passage[] => spread(list, limit).map(({ path, locator, text }) => ({ path, locator, text, score: 0 }))
    if (words.length === 0) return only === undefined ? [] : plain(chunks)
    const df = new Map(words.map((w) => [w, chunks.filter((c) => c.low.includes(w)).length]))
    const average = chunks.reduce((sum, c) => sum + c.low.length, 0) / chunks.length
    const scored = chunks
      .map((c) => {
        const title = fold(c.path)
        let score = 0
        for (const w of words) {
          const n = df.get(w) ?? 0
          const idf = Math.log(1 + (chunks.length - n + 0.5) / (n + 0.5))
          const tf = c.low.split(w).length - 1
          score += (idf * tf * 2.2) / (tf + 1.2 * (0.25 + (0.75 * c.low.length) / average)) + (title.includes(w) ? idf * 0.6 : 0)
        }
        return { ...c, score }
      })
      .filter((c) => c.score > 0)
      .sort((x, y) => y.score - x.score)
    if (only !== undefined && scored.length === 0) return plain(chunks)
    const perFile = new Map<string, number>()
    return scored
      .filter((c) => {
        const n = perFile.get(c.path) ?? 0
        perFile.set(c.path, n + 1)
        return only !== undefined || n < 3
      })
      .slice(0, limit)
      .map(({ path, locator, text, score }) => ({ path, locator, text, score }))
  }

  // How many passages a file has in all, to say how much of it an answer was based on.
  passageCount(path: string): number {
    return this.chunksOf(path).length
  }

  // Splits a file into passages of a few sentences and remembers where each one is: a heading, a page or a moment.
  private chunksOf(path: string): { path: string; locator: string | null; text: string }[] {
    const out: { path: string; locator: string | null; text: string }[] = []
    const push = (locator: string | null, text: string): void => {
      for (let rest = text.trim(); rest !== ''; ) {
        const cut = rest.length <= 1100 ? rest.length : Math.max(rest.lastIndexOf('. ', 1000) + 1, rest.lastIndexOf('\n', 1000), 600)
        out.push({ path, locator, text: rest.slice(0, cut).trim() })
        rest = rest.slice(cut).trim()
      }
    }
    const transcript = this.transcriptOf(path)
    if (transcript !== null) {
      let start: string | null = null
      let said: string[] = []
      for (const raw of (this.text(transcript) ?? '').split(/\r?\n/)) {
        const line = raw.trim()
        const m = /^((?:\d+:)?\d+:\d+)[.,]\d+\s+-->/.exec(line)
        if (m !== null) {
          if (said.join(' ').length > 600) {
            push(start, said.join(' '))
            said = []
            start = null
          }
          start ??= 't=' + formatTime((m[1] ?? '').split(':').reduce((t, p) => t * 60 + Number(p), 0))
        } else if (line !== '' && !/^\d+$|^WEBVTT/.test(line)) said.push(line.replace(/<[^>]+>/g, ''))
      }
      push(start, said.join(' '))
      return out
    }
    const note = kindOf(path) === 'markdown'
    for (const { text, page } of this.bodies(path)) {
      if (page !== undefined) {
        push('page=' + page, text)
        continue
      }
      let heading: string | null = null
      let held: string[] = []
      const flush = (): void => {
        if (held.some((l) => l.trim() !== '' && !/^#{1,6}\s/.test(l))) push(heading, held.join('\n'))
        held = []
      }
      for (const line of (note ? frontmatterOf(text).body : text.slice(0, 200_000)).split('\n')) {
        const m = note ? /^#{1,6}\s+(.+?)\s*#*$/.exec(line) : null
        if (m !== null) {
          flush()
          heading = m[1] ?? null
        }
        held.push(line)
        if (line.trim() === '' && held.join('\n').length > 800) flush()
      }
      flush()
    }
    return out
  }

  // Places that name a note without linking to it.
  mentions(path: string, limit = 30): Mention[] {
    const note = this.note(path)
    const names = [...new Set([stem(path), ...(note === null ? [] : [note.title, ...note.aliases])])].filter((n) => n.length >= 3)
    if (names.length === 0) return []
    const pattern = new RegExp('(?<![\\p{L}\\p{N}_])(' + names.sort((x, y) => y.length - x.length).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')(?![\\p{L}\\p{N}_])', 'iu')
    const out: Mention[] = []
    for (const other of this.notes()) {
      if (other.path === path) continue
      if (out.length >= limit) break
      const text = this.text(other.path) ?? ''
      if (!pattern.test(text)) continue
      const lines = text.split('\n')
      const fenced = fencedLines(lines)
      const skip = text.slice(0, text.length - frontmatterOf(text).body.length).split('\n').length - 1
      for (let i = skip; i < lines.length; i++) {
        const line = lines[i] as string
        if (fenced[i] === true || /^#{1,6}\s/.test(line)) continue
        // NOTE: links and code are blanked out at the same length, so the column still points into the original line
        const bare = line.replace(/!?\[\[[^\]]*\]\]|!?\[[^\]]*\]\([^)]*\)|`[^`]*`|https?:\/\/\S+/g, (all) => '\x00'.repeat(all.length))
        const m = pattern.exec(bare)
        if (m === null) continue
        out.push({ path: other.path, line: i, column: m.index, match: m[1] ?? '', text: line.trim().slice(0, 200) })
        break
      }
    }
    return out
  }

  edges(): { edges: GraphEdge[]; unresolved: { source: string; target: string }[] } {
    const edges: GraphEdge[] = []
    const unresolved: { source: string; target: string }[] = []
    for (const note of this.notes()) {
      for (const ref of note.refs) {
        const target = this.resolve(ref.target, note.path)
        if (target === null) unresolved.push({ source: note.path, target: ref.target })
        else if (target !== note.path) edges.push({ source: note.path, target, type: ref.embed ? 'embed' : 'link', locator: ref.fragment })
      }
    }
    for (const path of this.files) {
      const transcript = this.transcriptOf(path)
      if (transcript !== null) edges.push({ source: path, target: transcript, type: 'transcript', locator: null })
    }
    return { edges, unresolved }
  }

  graph(): VaultGraph {
    const { edges, unresolved } = this.edges()
    return {
      vault: basename(this.root),
      generated: new Date().toISOString(),
      nodes: this.files.map((path) => {
        const e = this.entries.get(path) as Entry
        return {
          id: path,
          kind: kindOf(path),
          title: e.note?.title ?? baseName(path),
          tags: e.note?.tags ?? [],
          aliases: e.note?.aliases ?? [],
          size: e.size,
          modified: new Date(e.mtime).toISOString()
        }
      }),
      edges,
      unresolved
    }
  }

  // Works out, before anything is moved, which notes need their links rewritten so they keep pointing at the same files.
  async planMove(from: string, to: string): Promise<{ path: string; content: string }[]> {
    await this.refresh()
    const moves = new Map<string, string>()
    for (const f of this.files) if (f === from || f.startsWith(from + '/')) moves.set(f, to + f.slice(from.length))
    if (moves.size === 0) return []
    const moved = (path: string): string => moves.get(path) ?? path
    const newFiles = this.files.map(moved)
    setAliases(newFiles, this.aliases(moved))
    const out: { path: string; content: string }[] = []
    for (const [path, entry] of this.entries) {
      if (entry.note === null || entry.text === null || entry.note.refs.length === 0) continue
      const content = rewriteLinks(entry.text, path, moved(path), moves, this.files, newFiles)
      // NOTE: a file that did not decode cleanly would be damaged by writing it back, so its links are left alone
      if (content !== entry.text && !entry.text.includes('\u{fffd}')) out.push({ path: moved(path), content })
    }
    return out
  }
}
