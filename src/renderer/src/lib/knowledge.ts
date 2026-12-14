import yaml from 'js-yaml'
import { create } from 'zustand'
import { readForContext, useStore } from '../store'
import { baseName, dirName, extOf, isTextKind, kindOf, stem } from './files'
import { splitFrontmatter } from './markdown'
import { pdfText } from './pdf'

export interface FileTerms {
  mtime: number
  size: number
  terms: [string, number][]
  props: string[]
}

interface KnowledgeState {
  root: string | null
  files: Record<string, FileTerms>
  building: boolean
  progress: { done: number; total: number }
  version: number
}

export const useKnowledge = create<KnowledgeState>()(() => ({ root: null, files: {}, building: false, progress: { done: 0, total: 0 }, version: 0 }))

const set = useKnowledge.setState
const get = useKnowledge.getState
const CACHE = '.sandox/terms.json'
const CACHE_VERSION = 3
const TERMS_PER_FILE = 80

const STOP = new Set(
  `a about above after again against all also am an and any are aren as at be because been before being below between both but by can cannot could did do does doing don down during each etc few for from further get got had has have having he her here hers herself him himself his how however i if in into is isn it its itself just let like make many may me might more most much must my myself need new no nor not now of off on once one only or other our ours ourselves out over own per same she should so some such than that the their theirs them themselves then there these they this those through to too under until up upon us use used using very via was we were what when where which while who whom why will with within without would yes yet you your yours yourself yourselves true false null none http https www com org html md png jpg jpeg pdf docx json yaml yml todo done the and file files note notes page untitled
  و در به از که این را با است برای آن یک تا ها های می شود بر هم نیز اما یا اگر هر شد کرد کند کنند باید شده بود دارد همه چه وی ما من تو او آنها ایشان خود چون پس بین روی زیر بعد قبل دیگر بسیار حتی فقط سپس هنوز ولی همچنین کرده بودن داشت داشته نمی نیست هستند هست اینکه آنکه چنین چند کنیم کنید گفت`.split(/\s+/)
)

const WORD = /[\p{L}][\p{L}\p{N}'’_-]*[\p{L}\p{N}]/gu

const addWords = (counts: Map<string, number>, text: string, weight: number): void => {
  for (const m of text.toLowerCase().matchAll(WORD)) {
    const w = m[0].replace(/['’]s$/, '')
    if (w.length < 3 || w.length > 40 || STOP.has(w) || /^\d/.test(w)) continue
    counts.set(w, (counts.get(w) ?? 0) + weight)
  }
}

const scalar = (v: unknown): string | null =>
  typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? String(v) : v instanceof Date ? v.toISOString().slice(0, 10) : null

const collect = (value: unknown, counts: Map<string, number>, depth = 0): void => {
  if (depth > 6) return
  if (Array.isArray(value)) value.slice(0, 500).forEach((v) => collect(v, counts, depth + 1))
  else if (value !== null && typeof value === 'object')
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      addWords(counts, k.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]/g, ' '), 1)
      collect(v, counts, depth + 1)
    }
  else {
    const s = scalar(value)
    if (s !== null) addWords(counts, s, 1)
  }
}

const propsOf = (data: Record<string, unknown>): string[] =>
  Object.entries(data).flatMap(([k, v]) => {
    if (k === 'tags' || k === 'tag' || k === 'aliases') return []
    const values = (Array.isArray(v) ? v : [v]).map(scalar).filter((x): x is string => x !== null && x.length <= 40)
    return values.length === 0 ? [`key:${k}`] : values.slice(0, 6).map((x) => `${k}:${x}`)
  })

const tagsOf = (data: Record<string, unknown> | null, body: string): string[] => {
  const fm = data?.tags ?? data?.tag
  const list = (Array.isArray(fm) ? fm : typeof fm === 'string' ? fm.split(/[,\s]+/) : []).map((t) => String(t).replace(/^#/, ''))
  const inline = [...body.matchAll(/(?:^|\s)#([\p{L}\p{N}_/-]*[\p{L}_/-][\p{L}\p{N}_/-]*)/gu)].map((m) => m[1] ?? '')
  return [...new Set([...list, ...inline].filter((t) => t !== '').map((t) => t.toLowerCase()))]
}

const analyzeFile = async (path: string): Promise<{ terms: [string, number][]; props: string[] }> => {
  const counts = new Map<string, number>()
  const props: string[] = []
  const kind = kindOf(path)
  addWords(counts, stem(path).replace(/[_-]/g, ' '), 4)
  addWords(counts, dirName(path).replace(/[/_-]/g, ' '), 1)
  if (kind === 'markdown') {
    const src = await readForContext(path)
    const { data, body } = splitFrontmatter(src)
    const clean = body.replace(/```[\s\S]*?```/g, ' ').replace(/https?:\/\/\S+/g, ' ').replace(/\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g, '$1')
    for (const line of clean.split('\n')) addWords(counts, line, /^#{1,6}\s/.test(line) ? 3 : 1)
    const tags = tagsOf(data, clean)
    tags.forEach((t) => addWords(counts, t.replace(/[/_-]/g, ' '), 3))
    props.push(...tags.map((t) => `#${t}`))
    if (data !== null) {
      props.push(...propsOf(data))
      collect(data, counts)
    }
  } else if (kind === 'json' || kind === 'yaml') {
    const src = await readForContext(path)
    try {
      const parsed: unknown = kind === 'json' ? JSON.parse(src) : yaml.load(src)
      const top = Array.isArray(parsed) ? parsed[0] : parsed
      if (top !== null && typeof top === 'object') props.push(...Object.keys(top as Record<string, unknown>).slice(0, 30).map((k) => `key:${k}`))
      collect(parsed, counts)
    } catch {
      addWords(counts, src.slice(0, 200_000), 1)
    }
  } else if (kind === 'csv') {
    const src = await readForContext(path)
    const [head = '', ...rows] = src.split('\n')
    head.split(/[,\t]/).forEach((h) => {
      const k = h.trim().replace(/^"|"$/g, '')
      if (k !== '') props.push(`key:${k}`)
    })
    addWords(counts, head, 3)
    addWords(counts, rows.slice(0, 400).join('\n'), 1)
  } else if (kind === 'pdf') addWords(counts, await pdfText(path, 60_000), 1)
  else if (kind === 'docx') addWords(counts, (await window.sandox.vault.docx(path)).text.slice(0, 200_000), 1)
  else if (kind === 'video' || kind === 'audio') {
    // NOTE: a recording has no text of its own, so the subtitle file next to it stands in for what is said in it
    const prefix = path.slice(0, path.length - extOf(path).length).toLowerCase()
    const transcript = useStore.getState().files.find((f) => f.toLowerCase().startsWith(prefix) && /\.(vtt|srt)$/i.test(f))
    if (transcript !== undefined) addWords(counts, (await readForContext(transcript)).replace(/^\d+$|-->.*$|^WEBVTT.*$/gm, ' ').slice(0, 200_000), 1)
  } else if (isTextKind(kind)) addWords(counts, (await readForContext(path)).slice(0, 200_000), 1)
  props.push(`type:${kind}`)
  const terms = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, TERMS_PER_FILE)
  return { terms, props: [...new Set(props)] }
}

const loadCache = async (): Promise<Record<string, FileTerms>> => {
  try {
    if (!(await window.sandox.vault.exists(CACHE))) return {}
    const raw = JSON.parse(await window.sandox.vault.readText(CACHE)) as { version: number; files: Record<string, FileTerms> }
    return raw.version === CACHE_VERSION ? raw.files : {}
  } catch {
    return {}
  }
}

let queued = false

export const buildKnowledge = async (): Promise<void> => {
  const { vault, files, meta } = useStore.getState()
  if (vault === null) return
  if (get().building) {
    queued = true
    return
  }
  const fresh = get().root !== vault.root
  set({ building: true, ...(fresh ? { root: vault.root, files: {} } : {}) })
  const known = fresh ? await loadCache() : get().files
  const next: Record<string, FileTerms> = {}
  const todo: string[] = []
  for (const f of files) {
    const m = meta[f]
    const k = known[f]
    if (m !== undefined && k !== undefined && k.mtime === m.mtime && k.size === m.size) next[f] = k
    else todo.push(f)
  }
  const changed = todo.length > 0 || Object.keys(known).length !== Object.keys(next).length
  set({ progress: { done: 0, total: todo.length }, ...(fresh ? { files: next, version: get().version + 1 } : {}) })
  let done = 0
  const worker = async (): Promise<void> => {
    for (let f = todo.shift(); f !== undefined; f = todo.shift()) {
      const m = useStore.getState().meta[f]
      try {
        next[f] = { ...(await analyzeFile(f)), mtime: m?.mtime ?? 0, size: m?.size ?? 0 }
      } catch {
        next[f] = { terms: [], props: [`type:${kindOf(f)}`], mtime: m?.mtime ?? 0, size: m?.size ?? 0 }
      }
      done++
      if (done % 8 === 0) set({ progress: { done, total: done + todo.length } })
    }
  }
  await Promise.all([worker(), worker(), worker()])
  set({ files: next, building: false, progress: { done, total: done }, version: get().version + 1 })
  if (changed) await window.sandox.vault.writeText(CACHE, JSON.stringify({ version: CACHE_VERSION, files: next })).catch(() => undefined)
  if (queued) {
    queued = false
    await buildKnowledge()
  }
}

export interface Analysis {
  paths: string[]
  keywords: Record<string, string[]>
  vectors: Record<string, Map<string, number>>
  df: Map<string, number>
  hubs: { term: string; files: string[]; weight: number }[]
  neighbours: Record<string, { path: string; score: number }[]>
  clusters: Record<string, number>
  clusterLabels: string[][]
  props: { prop: string; files: string[] }[]
}

export const analyze = (files: Record<string, FileTerms>, maxHubs = 48, semantic?: Record<string, { path: string; score: number }[]>): Analysis => {
  const paths = Object.keys(files).filter((p) => (files[p]?.terms.length ?? 0) > 0)
  const n = Math.max(paths.length, 1)
  const df = new Map<string, number>()
  for (const p of paths) for (const [t] of files[p]?.terms ?? []) df.set(t, (df.get(t) ?? 0) + 1)
  const vectors: Record<string, Map<string, number>> = {}
  const keywords: Record<string, string[]> = {}
  const hubWeight = new Map<string, number>()
  for (const p of paths) {
    const terms = files[p]?.terms ?? []
    const total = terms.reduce((a, [, c]) => a + c, 0) || 1
    const v = new Map<string, number>()
    for (const [t, c] of terms) {
      const d = df.get(t) ?? 1
      const idf = Math.log((n + 1) / d) + (n < 4 ? 1 : 0)
      v.set(t, (c / total) * idf)
    }
    const norm = Math.sqrt([...v.values()].reduce((a, w) => a + w * w, 0)) || 1
    for (const [t, w] of v) v.set(t, w / norm)
    vectors[p] = v
    keywords[p] = [...v.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([t]) => t)
    for (const t of keywords[p] ?? []) if ((df.get(t) ?? 0) >= 2) hubWeight.set(t, (hubWeight.get(t) ?? 0) + (v.get(t) ?? 0))
  }
  const maxShare = n <= 6 ? 1 : 0.6
  const hubs = [...hubWeight.entries()]
    .filter(([t]) => (df.get(t) ?? 0) / n <= maxShare)
    .sort((a, b) => b[1] - a[1])
    .slice(0, maxHubs)
    .map(([term, weight]) => ({ term, weight, files: paths.filter((p) => (keywords[p] ?? []).includes(term)) }))

  const capped = paths.slice(0, 2500)
  const inMap = new Set(capped)
  const neighbours: Record<string, { path: string; score: number }[]> = {}
  // NOTE: similarity is summed through the terms two files share, so files with nothing in common are never compared
  const postings = new Map<string, [number, number][]>()
  capped.forEach((p, i) => {
    for (const [t, w] of vectors[p] ?? []) {
      const list = postings.get(t)
      if (list === undefined) postings.set(t, [[i, w]])
      else list.push([i, w])
    }
  })
  const acc = new Float64Array(capped.length)
  for (let i = 0; i < capped.length; i++) {
    const a = capped[i] as string
    const near = semantic?.[a]
    if (near !== undefined) {
      neighbours[a] = near.filter((nb) => inMap.has(nb.path))
      continue
    }
    const touched: number[] = []
    for (const [t, w] of vectors[a] ?? []) {
      for (const [j, o] of postings.get(t) ?? []) {
        if (j === i) continue
        if (acc[j] === 0) touched.push(j)
        acc[j] = (acc[j] ?? 0) + w * o
      }
    }
    const scores: { path: string; score: number }[] = []
    for (const j of touched) {
      const score = acc[j] ?? 0
      acc[j] = 0
      if (score > 0.06) scores.push({ path: capped[j] as string, score })
    }
    neighbours[a] = scores.sort((x, y) => y.score - x.score).slice(0, 5)
  }

  const incoming: Record<string, { path: string; score: number }[]> = {}
  for (const [q, list] of Object.entries(neighbours)) for (const nb of list) (incoming[nb.path] ??= []).push({ path: q, score: nb.score * 0.5 })
  const label: Record<string, number> = Object.fromEntries(capped.map((p, i) => [p, i]))
  for (let iter = 0; iter < 12; iter++) {
    let moved = 0
    for (const p of capped) {
      const votes = new Map<number, number>()
      for (const nb of [...(neighbours[p] ?? []), ...(incoming[p] ?? [])]) {
        const l = label[nb.path] as number
        votes.set(l, (votes.get(l) ?? 0) + nb.score)
      }
      const best = [...votes.entries()].sort((a, b) => b[1] - a[1])[0]
      if (best !== undefined && best[0] !== label[p]) {
        label[p] = best[0]
        moved++
      }
    }
    if (moved === 0) break
  }
  const ids = [...new Set(Object.values(label))]
  const sizes = new Map(ids.map((id) => [id, Object.values(label).filter((l) => l === id).length]))
  const ordered = ids.sort((a, b) => (sizes.get(b) ?? 0) - (sizes.get(a) ?? 0))
  const clusters: Record<string, number> = {}
  for (const p of capped) clusters[p] = ordered.indexOf(label[p] as number)
  const clusterLabels = ordered.map((id) => {
    const weight = new Map<string, number>()
    for (const p of capped) {
      if (label[p] !== id) continue
      for (const [t, w] of vectors[p] ?? []) weight.set(t, (weight.get(t) ?? 0) + w)
    }
    return [...weight.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([t]) => t)
  })

  const propFiles = new Map<string, string[]>()
  for (const p of Object.keys(files)) for (const prop of files[p]?.props ?? []) propFiles.set(prop, [...(propFiles.get(prop) ?? []), p])
  const props = [...propFiles.entries()]
    .filter(([prop, list]) => list.length >= 2 || prop.startsWith('#'))
    .map(([prop, list]) => ({ prop, files: list }))
    .sort((a, b) => b.files.length - a.files.length)

  return { paths, keywords, vectors, df, hubs, neighbours, clusters, clusterLabels, props }
}

export const propLabel = (prop: string): string =>
  prop.startsWith('key:') ? `{${prop.slice(4)}}` : prop.startsWith('type:') ? `${prop.slice(5)} files` : prop

export const fileLabel = (path: string): string => (kindOf(path) === 'markdown' ? stem(path) : baseName(path))

let memo: { files: Record<string, FileTerms>; analysis: Analysis } | null = null

export const useAnalysis = (): Analysis => {
  const files = useKnowledge((s) => s.files)
  if (memo === null || memo.files !== files) memo = { files, analysis: analyze(files) }
  return memo.analysis
}
