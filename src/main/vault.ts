import { shell } from 'electron'
import { watch, type FSWatcher } from 'node:fs'
import { access, cp, mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, resolve, sep } from 'node:path'
import mammoth from 'mammoth'
import { linkNameFor } from '@shared/files'
import type { AskReply, DocFile, DocxContent, Mention, NoteUpdate, NoteVersion, SearchHit, Snapshot, VaultInfo, WriteResult } from '@shared/types'
import { DocStore } from './docs'
import { History } from './history'
import { atomicWrite, isIgnored, VaultIndex } from './indexer'
import { getSettings } from './settings'

let root: string | null = null
let watcher: FSWatcher | null = null
let index: VaultIndex | null = null
let docs: DocStore | null = null
let history: History | null = null
let stale = true
let scanning: Promise<void> = Promise.resolve()

const moved = new Map<string, number>()

export const currentRoot = (): string => {
  if (root === null) throw new Error('No vault is open')
  return root
}

export const hasVault = (): boolean => root !== null

const currentIndex = (): VaultIndex => {
  if (index === null) throw new Error('No vault is open')
  return index
}

const currentDocs = (): DocStore => {
  if (docs === null) throw new Error('No vault is open')
  return docs
}

export const resolveInVault = (rel: string): string => {
  const base = currentRoot()
  const full = resolve(base, rel)
  if (full !== base && !full.startsWith(base.endsWith(sep) ? base : base + sep)) throw new Error(`Path escapes the vault: ${rel}`)
  return full
}

// NOTE: the watcher also reports the app's own writes and moves; those are dropped so a save does not trigger a reload
const isOwn = async (rel: string): Promise<boolean> => {
  const at = moved.get(rel)
  if (at !== undefined) {
    if (Date.now() - at < 1500) return true
    moved.delete(rel)
  }
  return (await docs?.isOwn(rel)) ?? false
}

export const loadVault = async (dir: string, onChange: (paths: string[]) => void): Promise<VaultInfo> => {
  const info = await stat(dir)
  if (!info.isDirectory()) throw new Error(`${dir} is not a folder`)
  const opened = resolve(dir)
  root = opened
  index = new VaultIndex(opened)
  history = new History(opened)
  docs = new DocStore(resolveInVault, history)
  stale = true
  moved.clear()
  watcher?.close()
  const pending = new Set<string>()
  let timer: NodeJS.Timeout | null = null
  let since = 0
  const report = async (): Promise<void> => {
    timer = null
    const paths = [...pending]
    pending.clear()
    const own = await Promise.all(paths.map(isOwn))
    const outside = paths.filter((_p, i) => own[i] !== true)
    if (outside.length === 0 || root !== opened) return
    stale = true
    onChange(outside)
  }
  watcher = watch(opened, { recursive: true }, (_event, filename) => {
    if (filename === null) return
    const rel = filename.toString().split(sep).join('/')
    if (rel.split('/').some(isIgnored)) return
    if (pending.size === 0) since = Date.now()
    pending.add(rel)
    // NOTE: waits for a burst of changes to end, but not for longer than a second, so a long sync still shows up as it happens
    if (timer !== null) clearTimeout(timer)
    timer = setTimeout(() => void report(), Math.max(0, Math.min(200, since + 1000 - Date.now())))
  })
  watcher.on('error', (err) => console.error('Vault watcher:', err.message))
  return { root: opened, name: basename(opened) }
}

const fresh = async (): Promise<VaultIndex> => {
  const current = currentIndex()
  if (stale) {
    stale = false
    scanning = current.refresh()
  }
  await scanning
  return current
}

export const snapshot = async (rescan = false): Promise<Snapshot> => {
  if (rescan) stale = true
  const current = await fresh()
  return { tree: current.tree, index: current.notes(), meta: current.meta() }
}

export const entry = async (rel: string): Promise<NoteUpdate | null> => {
  const current = await fresh()
  if (!(await current.touch(rel))) return null
  const meta = current.metaOf(rel)
  return meta === null ? null : { note: current.note(rel), meta }
}

export const readText = (rel: string): Promise<string> => readFile(resolveInVault(rel), 'utf8')

export const readDoc = (rel: string): Promise<DocFile> => currentDocs().read(rel)

export const readBinary = async (rel: string): Promise<Uint8Array> => new Uint8Array(await readFile(resolveInVault(rel)))

export const exists = async (rel: string): Promise<boolean> =>
  access(resolveInVault(rel)).then(
    () => true,
    () => false
  )

export const writeText = async (rel: string, content: string, base?: string, keep?: boolean): Promise<WriteResult> => {
  const result = await currentDocs().write(rel, content, base, keep)
  const hidden = rel.split('/').some(isIgnored)
  if (!hidden && (result.conflict !== null || !(await currentIndex().touch(rel)))) stale = true
  return result
}

export const createText = async (rel: string, content: string): Promise<boolean> => {
  const made = await currentDocs().create(rel, content)
  if (made) stale = true
  return made
}

export const versions = async (rel: string): Promise<NoteVersion[]> => (await history?.list(rel)) ?? []

export const readVersion = (rel: string, at: number): Promise<string> => {
  if (history === null) throw new Error('No vault is open')
  return history.read(rel, at)
}

export const makeDir = async (rel: string): Promise<void> => {
  await mkdir(resolveInVault(rel), { recursive: true })
  stale = true
}

// Returns the notes whose links were rewritten to follow the moved file or folder.
export const move = async (from: string, to: string): Promise<string[]> => {
  const source = resolveInVault(from)
  const target = resolveInVault(to)
  if (from.toLowerCase() !== to.toLowerCase() && (await exists(to))) throw new Error(`${to} already exists`)
  stale = true
  const current = await fresh()
  const plan = await current.planMove(from, to)
  const files = current.files.filter((f) => f === from || f.startsWith(from + '/'))
  await mkdir(dirname(target), { recursive: true })
  for (const path of [from, to, ...files, ...files.map((f) => to + f.slice(from.length))]) moved.set(path, Date.now())
  await rename(source, target)
  for (const f of files) await history?.move(f, to + f.slice(from.length)).catch((err: Error) => console.error('Version history:', err.message))
  // NOTE: one note that cannot be written must not leave the links in all the others broken
  const failed: string[] = []
  for (const change of plan) await currentDocs().write(change.path, change.content, undefined, true).catch(() => failed.push(change.path))
  stale = true
  if (failed.length > 0) throw new Error(`Moved, but the links in ${failed.join(', ')} could not be updated`)
  return plan.map((change) => change.path)
}

export const trash = async (rel: string): Promise<void> => {
  await shell.trashItem(resolveInVault(rel))
  stale = true
}

export const reveal = async (rel: string): Promise<void> => shell.showItemInFolder(resolveInVault(rel))

export const openExternal = async (rel: string): Promise<void> => {
  const error = await shell.openPath(resolveInVault(rel))
  if (error !== '') throw new Error(error)
}

export const search = async (query: string): Promise<SearchHit[]> => (await fresh()).search(query)

export const exportGraph = async (): Promise<string> => {
  const rel = '.sandox/graph.json'
  const full = resolveInVault(rel)
  await mkdir(dirname(full), { recursive: true })
  await atomicWrite(full, JSON.stringify((await fresh()).graph(), null, 2))
  return rel
}

const freeName = async (dir: string, name: string): Promise<string> => {
  const ext = extname(name)
  const base = basename(name, ext)
  for (let i = 0; ; i++) {
    const rel = [dir, `${base}${i === 0 ? '' : ` ${i}`}${ext}`].filter((p) => p !== '').join('/')
    if (!(await exists(rel))) return rel
  }
}

export const importFiles = async (sources: string[], dir: string): Promise<string[]> => {
  const added: string[] = []
  const target = resolveInVault(dir)
  for (const source of sources) {
    const folder = (await stat(source)).isDirectory()
    if (folder && (target === source || target.startsWith(source + sep))) throw new Error('A folder cannot be added to itself')
    const rel = await freeName(dir, basename(source))
    await mkdir(target, { recursive: true })
    await cp(source, resolveInVault(rel), { recursive: folder, errorOnExist: true, force: false })
    if (!folder) added.push(rel)
  }
  stale = true
  if (added.length === 0 && sources.length > 0) await fresh()
  return added
}

// Saves something pasted into a note, such as a screenshot, and returns the text that links to it.
export const attach = async (name: string, bytes: Uint8Array): Promise<string> => {
  const clean = basename(name).replace(/[\\/:*?"<>|#^[\]]+/g, ' ').replace(/^\.+/, '').trim()
  const rel = await freeName(getSettings().attachments, clean === '' ? 'Pasted file' : clean)
  await mkdir(dirname(resolveInVault(rel)), { recursive: true })
  await writeFile(resolveInVault(rel), bytes, { flag: 'wx' })
  stale = true
  return linkNameFor(rel, (await fresh()).files)
}

export const mentions = async (rel: string): Promise<Mention[]> => (await fresh()).mentions(rel)

export const unreadPdfs = async (): Promise<string[]> => (await fresh()).unreadPdfs()

export const pdfPages = async (rel: string): Promise<string[] | null> => (await fresh()).pdfPages(rel)

export const keepPdfPages = async (rel: string, pages: string[]): Promise<void> => (await fresh()).keepPdfPages(rel, pages)

export const passages = async (question: string, limit: number, only: string | null): Promise<AskReply> => {
  const current = await fresh()
  const sources = current.passages(question, limit, only ?? undefined)
  return { sources, coverage: only === null ? null : { used: sources.length, total: current.passageCount(only) } }
}

export const docx = async (rel: string): Promise<DocxContent> => {
  const path = resolveInVault(rel)
  const [html, text] = await Promise.all([mammoth.convertToHtml({ path }), mammoth.extractRawText({ path })])
  return { html: html.value, text: text.value }
}
