import { chmod, readdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import yaml from 'js-yaml'
import { baseName, dirName, extOf, kindOf, relativePath, resolveLink, safeDecode, setAliases, stem } from '@shared/files'
import type { FileMeta, GraphEdge, LinkRef, NoteIndexEntry, SearchHit, TaskItem, TreeNode, VaultGraph } from '@shared/types'

const IGNORED = new Set(['.git', '.obsidian', '.trash', '.DS_Store', 'node_modules', '.sandox'])
const TEXT = new Set([
  'md', 'markdown', 'mdx', 'txt', 'json', 'jsonc', 'canvas', 'yaml', 'yml', 'csv', 'tsv', 'toml', 'ini', 'xml', 'html', 'css', 'js', 'ts', 'tsx', 'jsx',
  'py', 'go', 'rs', 'sh', 'sql', 'org', 'rst', 'tex', 'bib', 'sty', 'cls', 'srt', 'vtt', 'log'
])
const MAX_TEXT_BYTES = 2 * 1024 * 1024
const READ_POOL = 24

export const isIgnored = (name: string): boolean => IGNORED.has(name) || name.startsWith('.')

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/
const FENCE = /(```|~~~)[\s\S]*?\1/g
const INLINE_CODE = /`[^`\n]*`/g
const WIKILINK = /(!?)\[\[([^\]|#^\n]+)([#^][^\]|\n]*)?(\|[^\]\n]*)?\]\]/g
const MDLINK = /(!?)\[([^\]\n]*)\]\(([^)\s#]+)(#[^)\s]*)?\)/g
const TAG = /(?:^|\s)#([\p{L}\p{N}_/-]*[\p{L}_/-][\p{L}\p{N}_/-]*)/gu
const TASK_LINE = /^\s*(?:[-*+]|\d+[.)])\s+\[([ xX])\]\s+(.*)$/
const SCHEME = /^[a-z][a-z0-9+.-]*:/i

const tasksOf = (src: string): TaskItem[] => {
  const tasks: TaskItem[] = []
  let fenced = false
  src.split('\n').forEach((line, i) => {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced
    const m = fenced ? null : TASK_LINE.exec(line)
    if (m !== null && (m[2] ?? '').trim() !== '') tasks.push({ line: i, text: (m[2] ?? '').trim(), done: m[1] !== ' ' })
  })
  return tasks
}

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
  const prose = body.replace(FENCE, ' ').replace(INLINE_CODE, ' ')
  const linkable = src.replace(FENCE, ' ').replace(INLINE_CODE, ' ')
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
    tasks: tasksOf(src)
  }
}

export const atomicWrite = async (full: string, content: string): Promise<void> => {
  const tmp = join(dirname(full), '.' + basename(full) + '.' + process.pid + '.' + Date.now().toString(36) + '.tmp')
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

const linkText = (written: string, oldPath: string, newPath: string): string => {
  const keepExt = written.toLowerCase().endsWith(baseName(oldPath).toLowerCase()) || extOf(newPath) !== 'md'
  const name = keepExt ? baseName(newPath) : stem(newPath)
  return written.includes('/') && dirName(newPath) !== '' ? dirName(newPath) + '/' + name : name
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
  let fenced = false
  return src
    .split('\n')
    .map((line) => {
      if (/^\s*(```|~~~)/.test(line)) fenced = !fenced
      if (fenced || (!line.includes('[[') && !line.includes(']('))) return line
      return line
        .replace(WIKILINK, (all, bang: string, target: string, fragment: string | undefined, alias: string | undefined) => {
          const written = target.trim()
          const old = resolveLink(written, oldFiles, oldNote)
          if (old === null) return all
          const want = moves.get(old) ?? old
          if (resolveLink(written, newFiles, newNote) === want) return all
          return bang + '[[' + linkText(written, old, want) + (fragment ?? '') + (alias ?? '') + ']]'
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
    })
    .join('\n')
}

interface Entry {
  size: number
  mtime: number
  created: number
  text: string | null
  note: NoteIndexEntry | null
}

export class VaultIndex {
  readonly root: string
  files: string[] = []
  tree: TreeNode[] = []
  private entries = new Map<string, Entry>()
  private queue: Promise<void> = Promise.resolve()

  constructor(root: string) {
    this.root = root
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
          found.set(path, { size: info.size, mtime: info.mtimeMs, created: info.birthtimeMs, text: null, note: null })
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

  // A video or recording is described by the subtitle file that sits next to it.
  transcriptOf(path: string): string | null {
    const kind = kindOf(path)
    if (kind !== 'video' && kind !== 'audio') return null
    const prefix = path.slice(0, path.length - extOf(path).length).toLowerCase()
    return this.files.find((f) => f.toLowerCase().startsWith(prefix) && /\.(vtt|srt)$/i.test(f)) ?? null
  }

  search(query: string, limit = 300): SearchHit[] {
    const needle = query.trim().toLowerCase()
    if (needle === '') return []
    const tag = needle.startsWith('#') ? needle.slice(1) : null
    const hits: SearchHit[] = []
    for (const path of this.files) {
      if (hits.length >= limit) break
      const entry = this.entries.get(path)
      if (entry?.text == null) continue
      let matched = false
      if (entry.text.toLowerCase().includes(needle)) {
        const lines = entry.text.split('\n')
        for (let i = 0; i < lines.length && hits.length < limit; i++) {
          const line = lines[i] as string
          if (!line.toLowerCase().includes(needle)) continue
          matched = true
          hits.push({ path, line: i + 1, text: line.trim().slice(0, 240) })
        }
      }
      const tags = entry.note?.tags ?? []
      if (!matched && tag !== null && tags.some((t) => t.toLowerCase() === tag)) hits.push({ path, line: 1, text: 'tags: ' + tags.join(', ') })
    }
    return hits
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
      if (content !== entry.text) out.push({ path: moved(path), content })
    }
    return out
  }
}
