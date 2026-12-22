export type FileKind = 'markdown' | 'json' | 'yaml' | 'csv' | 'code' | 'text' | 'tex' | 'pdf' | 'docx' | 'image' | 'video' | 'audio' | 'other'

export const GRAPH_TAB = 'sandox:graph'
export const LIBRARY_TAB = 'sandox:library'
export const MAP_TAB = 'sandox:map'

export const isViewTab = (path: string): boolean => path.startsWith('sandox:')
export const isKnownView = (path: string): boolean => path === GRAPH_TAB || path === LIBRARY_TAB || path === MAP_TAB

const KINDS: Record<string, FileKind> = {
  md: 'markdown', markdown: 'markdown', mdx: 'markdown',
  json: 'json', jsonc: 'json', canvas: 'json',
  yaml: 'yaml', yml: 'yaml',
  csv: 'csv', tsv: 'csv',
  pdf: 'pdf',
  docx: 'docx',
  png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', webp: 'image', svg: 'image', bmp: 'image', avif: 'image', ico: 'image',
  txt: 'text', log: 'text', env: 'text', org: 'text', rst: 'text', srt: 'text', vtt: 'text',
  tex: 'tex', latex: 'tex', bib: 'code', sty: 'code', cls: 'code',
  mp4: 'video', m4v: 'video', mov: 'video', webm: 'video', mkv: 'video', ogv: 'video',
  mp3: 'audio', m4a: 'audio', aac: 'audio', wav: 'audio', flac: 'audio', ogg: 'audio', oga: 'audio', opus: 'audio',
  js: 'code', mjs: 'code', cjs: 'code', ts: 'code', tsx: 'code', jsx: 'code', py: 'code', go: 'code', rs: 'code', rb: 'code',
  java: 'code', kt: 'code', swift: 'code', c: 'code', h: 'code', cpp: 'code', cs: 'code', php: 'code', sh: 'code', zsh: 'code',
  bash: 'code', sql: 'code', html: 'code', htm: 'code', css: 'code', scss: 'code', xml: 'code', toml: 'code', ini: 'code',
  lua: 'code', r: 'code', dart: 'code', vue: 'code', svelte: 'code', graphql: 'code', proto: 'code', dockerfile: 'code'
}

export const extOf = (path: string): string => {
  const name = baseName(path)
  const dot = name.lastIndexOf('.')
  // NOTE: a bare name is not an extension, or a link to a note called “Go” or “SQL” would be taken for a code file
  if (dot <= 0) return name.toLowerCase() === 'dockerfile' ? 'dockerfile' : ''
  return name.slice(dot + 1).toLowerCase()
}

export const kindOf = (path: string): FileKind => KINDS[extOf(path)] ?? 'other'

// “v1.2” and “2024.01.15” are note names, not files with the extension “2” or “15”.
export const withNoteExt = (name: string): string => (/\.[a-z0-9]{1,9}$/i.test(name) && kindOf(name) !== 'other' ? name : `${name}.md`)

export const isTextKind = (kind: FileKind): boolean => ['markdown', 'json', 'yaml', 'csv', 'code', 'text', 'tex'].includes(kind)

export const isMedia = (kind: FileKind): boolean => kind === 'video' || kind === 'audio'

export const baseName = (path: string): string => path.slice(path.lastIndexOf('/') + 1)

export const dirName = (path: string): string => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '')

export const stem = (path: string): string => {
  const name = baseName(path)
  const dot = name.lastIndexOf('.')
  return dot <= 0 ? name : name.slice(0, dot)
}

export const joinPath = (dir: string, name: string): string => (dir === '' ? name : `${dir}/${name}`)

export const vaultUrl = (path: string, rev = 0): string =>
  `vault://local/${path.split('/').map(encodeURIComponent).join('/')}${rev > 0 ? `?v=${rev}` : ''}`

const normalize = (path: string): string => {
  const out: string[] = []
  for (const part of path.split('/')) {
    if (part === '..') out.pop()
    else if (part !== '.' && part !== '') out.push(part)
  }
  return out.join('/')
}

export const resolveRelative = (from: string, href: string): string => normalize(joinPath(dirName(from), href))

export const safeDecode = (value: string): string => {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

// NOTE: macOS may store “é” as two characters where a link has one; both spellings must find the same file
const keyOf = (path: string): string => path.toLowerCase().normalize('NFC')

interface Resolver {
  exact: Map<string, string>
  byName: Map<string, string>
  byTail: Map<string, string>
  subtitles: Map<string, string>
  aliases: Map<string, string>
}

const resolvers = new WeakMap<readonly string[], Resolver>()

const depthOf = (path: string): number => path.split('/').length

const buildResolver = (files: readonly string[], aliases: Record<string, string> = {}): Resolver => {
  const exact = new Map<string, string>()
  const byName = new Map<string, string>()
  const byTail = new Map<string, string>()
  const subtitles = new Map<string, string>()
  for (const f of files) {
    const lower = keyOf(f)
    if (!exact.has(lower)) exact.set(lower, f)
    const name = baseName(lower)
    const current = byName.get(name)
    if (current === undefined || depthOf(f) < depthOf(current)) byName.set(name, f)
    for (let at = lower.indexOf('/'); at >= 0; at = lower.indexOf('/', at + 1)) {
      const tail = lower.slice(at + 1)
      const best = tail.includes('/') ? byTail.get(tail) : undefined
      if (tail.includes('/') && (best === undefined || depthOf(f) < depthOf(best))) byTail.set(tail, f)
    }
    if (/\.(vtt|srt)$/.test(lower)) {
      const dir = dirName(lower)
      const parts = name.split('.').slice(0, -1)
      for (let n = parts.length; n > 0; n--) {
        const key = joinPath(dir, parts.slice(0, n).join('.'))
        if (!subtitles.has(key)) subtitles.set(key, f)
      }
    }
  }
  return { exact, byName, byTail, subtitles, aliases: new Map(Object.entries(aliases).map(([alias, path]) => [keyOf(alias), path])) }
}

// NOTE: the lookup tables are built once per file list, so resolving a link no longer scans every file
const resolverFor = (files: readonly string[]): Resolver => {
  const known = resolvers.get(files)
  if (known !== undefined) return known
  const built = buildResolver(files)
  resolvers.set(files, built)
  return built
}

export const setAliases = (files: readonly string[], aliases: Record<string, string>): void => {
  resolvers.set(files, buildResolver(files, aliases))
}

export const resolveLink = (target: string, files: readonly string[], from = ''): string | null => {
  const clean = target.split(/[#^|]/)[0]?.trim() ?? ''
  if (clean === '') return null
  const { exact, byName, byTail, aliases } = resolverFor(files)
  const lower = keyOf(clean).replace(/^\/+/, '')
  // NOTE: “Node.js” may be a script or a note called “Node.js”, so both readings are tried whatever the name looks like
  const hasExt = /\.[a-z0-9]+$/i.test(clean)
  for (const c of hasExt ? [lower, `${lower}.md`] : [`${lower}.md`, lower]) {
    const found = exact.get(c) ?? exact.get(keyOf(resolveRelative(from, c))) ?? (c.includes('/') ? byTail.get(c) : byName.get(c))
    if (found !== undefined) return found
  }
  return aliases.get(lower) ?? null
}

// A video or recording is described by the subtitle file that sits next to it: “talk.mp4” by “talk.srt” or “talk.en.vtt”.
export const transcriptFor = (path: string, files: readonly string[]): string | null => {
  if (!isMedia(kindOf(path))) return null
  return resolverFor(files).subtitles.get(keyOf(path.slice(0, path.length - extOf(path).length - 1))) ?? null
}

// The shortest wikilink text that leads to exactly this file: its name, or its full path when another file has the same name.
export const linkNameFor = (path: string, files: readonly string[], from = ''): string => {
  const strip = (p: string): string => (/\.md$/i.test(p) ? p.slice(0, -3) : p)
  return [strip(baseName(path)), baseName(path), strip(path)].find((name) => resolveLink(name, files, from) === path) ?? path
}

export const relativePath = (fromFile: string, to: string): string => {
  const base = dirName(fromFile).split('/').filter((p) => p !== '')
  const parts = to.split('/')
  let shared = 0
  while (shared < base.length && shared < parts.length - 1 && base[shared] === parts[shared]) shared++
  return [...base.slice(shared).map(() => '..'), ...parts.slice(shared)].join('/')
}

export const slug = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

export const flattenFiles = (nodes: { path: string; type: 'file' | 'dir'; children?: unknown[] }[]): string[] =>
  nodes.flatMap((n) => (n.type === 'file' ? [n.path] : flattenFiles((n.children ?? []) as typeof nodes)))

export const fuzzyScore = (query: string, target: string): number => {
  const q = query.toLowerCase()
  const t = target.toLowerCase()
  if (q === '') return 1
  const at = t.indexOf(q)
  if (at >= 0) return 1000 - at - t.length * 0.1 + (t.lastIndexOf('/') < at ? 200 : 0)
  let score = 0
  let ti = 0
  let streak = 0
  for (const ch of q) {
    const found = t.indexOf(ch, ti)
    if (found < 0) return -1
    streak = found === ti ? streak + 1 : 0
    score += 1 + streak * 2
    ti = found + 1
  }
  return score - t.length * 0.05
}

export const parseTime = (value: string): number | null => {
  const parts = value.trim().split(':').map(Number)
  if (parts.length === 0 || parts.length > 3 || parts.some((p) => !Number.isFinite(p) || p < 0)) return null
  return parts.reduce((total, p) => total * 60 + p, 0)
}

export const formatTime = (seconds: number): string => {
  const s = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0))
  const pad = (n: number): string => String(n).padStart(2, '0')
  return s >= 3600 ? `${Math.floor(s / 3600)}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}` : `${Math.floor(s / 60)}:${pad(s % 60)}`
}

export interface LinkTarget {
  file: string
  time: number | null
  page: number | null
  heading: string | null
}

export const parseTarget = (target: string): LinkTarget => {
  const [file = '', ...rest] = (target.split('|')[0] ?? '').split('#')
  const fragment = rest.join('#').trim()
  const time = /^t=(.+)$/.exec(fragment)
  const page = /^page=(\d+)$/.exec(fragment)
  return {
    file: file.trim(),
    time: time === null ? null : parseTime(time[1] ?? ''),
    page: page === null ? null : Number(page[1]),
    heading: fragment === '' || time !== null || page !== null ? null : fragment.replace(/^\^/, '')
  }
}
