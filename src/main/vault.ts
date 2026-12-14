import { shell } from 'electron'
import { createHash } from 'node:crypto'
import { watch, type FSWatcher } from 'node:fs'
import { access, copyFile, mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, resolve, sep } from 'node:path'
import mammoth from 'mammoth'
import type { DocFile, DocxContent, SearchHit, Snapshot, VaultInfo, WriteResult } from '@shared/types'
import { atomicWrite, isIgnored, VaultIndex } from './indexer'

let root: string | null = null
let watcher: FSWatcher | null = null
let index: VaultIndex | null = null
let stale = true

const own = new Map<string, number>()
const seen = new Map<string, string>()

const markOwn = (rel: string): void => {
  own.set(rel, Date.now())
  stale = true
}

// NOTE: the watcher also reports the app's own writes; those are dropped so a save does not trigger a second reload
const isOwn = (rel: string): boolean => {
  const at = own.get(rel)
  if (at === undefined) return false
  if (Date.now() - at < 1500) return true
  own.delete(rel)
  return false
}

const digest = (content: string): string => createHash('sha1').update(content).digest('hex')

export const currentRoot = (): string => {
  if (root === null) throw new Error('No vault is open')
  return root
}

export const hasVault = (): boolean => root !== null

const currentIndex = (): VaultIndex => {
  if (index === null) throw new Error('No vault is open')
  return index
}

export const resolveInVault = (rel: string): string => {
  const base = currentRoot()
  const full = resolve(base, rel)
  if (full !== base && !full.startsWith(base + sep)) throw new Error(`Path escapes the vault: ${rel}`)
  return full
}

export const loadVault = async (dir: string, onChange: (paths: string[]) => void): Promise<VaultInfo> => {
  const info = await stat(dir)
  if (!info.isDirectory()) throw new Error(`${dir} is not a folder`)
  root = resolve(dir)
  index = new VaultIndex(root)
  stale = true
  own.clear()
  seen.clear()
  watcher?.close()
  const pending = new Set<string>()
  let timer: NodeJS.Timeout | null = null
  watcher = watch(root, { recursive: true }, (_event, filename) => {
    if (filename === null) return
    const rel = filename.toString().split(sep).join('/')
    if (rel.split('/').some(isIgnored) || isOwn(rel)) return
    stale = true
    pending.add(rel)
    if (timer !== null) clearTimeout(timer)
    timer = setTimeout(() => {
      onChange([...pending])
      pending.clear()
    }, 200)
  })
  watcher.on('error', (err) => console.error('Vault watcher:', err.message))
  return { root, name: basename(root) }
}

const fresh = async (): Promise<VaultIndex> => {
  const current = currentIndex()
  if (stale) {
    stale = false
    await current.refresh()
  }
  return current
}

export const snapshot = async (): Promise<Snapshot> => {
  stale = true
  const current = await fresh()
  return { tree: current.tree, index: current.notes(), meta: current.meta() }
}

export const readText = (rel: string): Promise<string> => readFile(resolveInVault(rel), 'utf8')

export const readDoc = async (rel: string): Promise<DocFile> => {
  const full = resolveInVault(rel)
  const content = await readFile(full, 'utf8')
  seen.set(rel, digest(content))
  return { content, mtime: (await stat(full)).mtimeMs }
}

export const readBinary = async (rel: string): Promise<Uint8Array> => new Uint8Array(await readFile(resolveInVault(rel)))

export const exists = async (rel: string): Promise<boolean> =>
  access(resolveInVault(rel)).then(
    () => true,
    () => false
  )

const freePath = async (rel: string, label: string): Promise<string> => {
  const ext = extname(rel)
  const stemmed = rel.slice(0, rel.length - ext.length)
  for (let i = 0; ; i++) {
    const candidate = `${stemmed} (${label}${i === 0 ? '' : ` ${i + 1}`})${ext}`
    if (!(await exists(candidate))) return candidate
  }
}

// When baseMtime is given and the file changed on disk since the editor read it, the disk version is kept beside it instead of being overwritten.
export const writeText = async (rel: string, content: string, baseMtime?: number): Promise<WriteResult> => {
  const full = resolveInVault(rel)
  await mkdir(dirname(full), { recursive: true })
  let conflict: string | null = null
  if (baseMtime !== undefined) {
    const info = await stat(full).catch(() => null)
    if (info !== null && info.mtimeMs !== baseMtime) {
      const disk = await readFile(full, 'utf8')
      if (disk !== content && digest(disk) !== seen.get(rel)) {
        conflict = await freePath(rel, 'conflicted copy')
        markOwn(conflict)
        await writeFile(resolveInVault(conflict), disk, 'utf8')
      }
    }
  }
  markOwn(rel)
  await atomicWrite(full, content)
  markOwn(rel)
  seen.set(rel, digest(content))
  return { mtime: (await stat(full)).mtimeMs, conflict }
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
  const plan = await (await fresh()).planMove(from, to)
  await mkdir(dirname(target), { recursive: true })
  markOwn(from)
  markOwn(to)
  await rename(source, target)
  for (const change of plan) {
    markOwn(change.path)
    await atomicWrite(resolveInVault(change.path), change.content)
    seen.set(change.path, digest(change.content))
  }
  stale = true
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
  stale = true
  const rel = '.sandox/graph.json'
  const full = resolveInVault(rel)
  await mkdir(dirname(full), { recursive: true })
  await atomicWrite(full, JSON.stringify((await fresh()).graph(), null, 2))
  return rel
}

export const importFiles = async (sources: string[], dir: string): Promise<string[]> => {
  const added: string[] = []
  for (const source of sources) {
    if (!(await stat(source)).isFile()) continue
    const ext = extname(source)
    const name = basename(source, ext)
    for (let i = 0; ; i++) {
      const rel = [dir, `${name}${i === 0 ? '' : ` ${i}`}${ext}`].filter((p) => p !== '').join('/')
      if (await exists(rel)) continue
      await mkdir(dirname(resolveInVault(rel)), { recursive: true })
      await copyFile(source, resolveInVault(rel))
      added.push(rel)
      break
    }
  }
  stale = true
  return added
}

export const docx = async (rel: string): Promise<DocxContent> => {
  const path = resolveInVault(rel)
  const [html, text] = await Promise.all([mammoth.convertToHtml({ path }), mammoth.extractRawText({ path })])
  return { html: html.value, text: text.value }
}
