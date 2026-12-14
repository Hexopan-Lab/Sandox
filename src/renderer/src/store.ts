import { create } from 'zustand'
import type { FileMeta, NoteIndexEntry, Settings, SettingsPatch, TreeNode, VaultInfo } from '@shared/types'
import { baseName, dirName, flattenFiles, isKnownView, isTextKind, isViewTab, joinPath, kindOf, setAliases } from './lib/files'

export interface Doc {
  content: string
  saved: string
  mtime?: number
}

export type MdMode = 'edit' | 'split' | 'preview'
export type LeftPanel = 'files' | 'search' | 'tasks'

export interface Jump {
  path: string
  line?: number
  heading?: number
  page?: number
  n: number
}

export interface PromptRequest {
  title: string
  label?: string
  value: string
  confirm: string
  selectStem?: boolean
  resolve: (value: string | null) => void
}

export interface ConfirmRequest {
  title: string
  message: string
  confirm: string
  danger?: boolean
  resolve: (ok: boolean) => void
}

export interface MenuItem {
  label: string
  hint?: string
  icon?: string
  danger?: boolean
  separator?: boolean
  action?: () => void
}

export interface Toast {
  id: number
  message: string
  tone: 'info' | 'error' | 'success'
}

interface State {
  settings: Settings | null
  vault: VaultInfo | null
  tree: TreeNode[]
  files: string[]
  meta: Record<string, FileMeta>
  index: NoteIndexEntry[]
  tabs: string[]
  active: string | null
  docs: Record<string, Doc>
  revisions: Record<string, number>
  mdMode: MdMode
  leftPanel: LeftPanel | null
  side: string | null
  inspector: boolean
  focus: boolean
  palette: { query: string } | null
  recent: string[]
  jump: Jump | null
  settingsOpen: boolean
  prompt: PromptRequest | null
  confirmBox: ConfirmRequest | null
  menu: { x: number; y: number; items: MenuItem[] } | null
  toasts: Toast[]
  searchQuery: string
  expanded: Record<string, boolean>
  capture: boolean
}

const initial: State = {
  settings: null,
  vault: null,
  tree: [],
  files: [],
  meta: {},
  index: [],
  tabs: [],
  active: null,
  docs: {},
  revisions: {},
  mdMode: 'edit',
  leftPanel: 'files',
  side: null,
  inspector: false,
  focus: false,
  palette: null,
  recent: [],
  jump: null,
  settingsOpen: false,
  prompt: null,
  confirmBox: null,
  menu: null,
  toasts: [],
  searchQuery: '',
  expanded: {},
  capture: false
}

export const useStore = create<State>()(() => initial)

const set = useStore.setState
const get = useStore.getState
const api = (): typeof window.sandox => window.sandox

const saveTimers = new Map<string, number>()
let toastId = 0

const sessionKey = (root: string): string => `sandox.session:${root}`

const persistSession = (): void => {
  const { vault, tabs, active, mdMode, expanded, inspector, leftPanel, side, recent } = get()
  if (vault === null) return
  try {
    localStorage.setItem(sessionKey(vault.root), JSON.stringify({ tabs, active, mdMode, expanded, inspector, leftPanel, side, recent }))
  } catch {
    return
  }
}

export const toast = (message: string, tone: Toast['tone'] = 'info'): void => {
  const id = ++toastId
  set((s) => ({ toasts: [...s.toasts, { id, message, tone }] }))
  window.setTimeout(() => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), tone === 'error' ? 6000 : 3200)
}

export const reportError = (err: unknown): void => toast(err instanceof Error ? err.message : String(err), 'error')

export const askInput = (req: Omit<PromptRequest, 'resolve'>): Promise<string | null> =>
  new Promise((resolve) => set({ prompt: { ...req, resolve } }))

export const askConfirm = (req: Omit<ConfirmRequest, 'resolve'>): Promise<boolean> =>
  new Promise((resolve) => set({ confirmBox: { ...req, resolve } }))

export const openMenu = (x: number, y: number, items: MenuItem[]): void => set({ menu: { x, y, items } })

export const refreshVault = async (): Promise<void> => {
  const { tree, index, meta } = await api().vault.snapshot()
  const files = flattenFiles(tree)
  const aliases: Record<string, string> = {}
  for (const entry of index) for (const alias of entry.aliases) aliases[alias.toLowerCase()] ??= entry.path
  setAliases(files, aliases)
  set({ tree, index, files, meta: Object.fromEntries(meta.map((m) => [m.path, m])) })
}

export const loadDoc = async (path: string): Promise<void> => {
  const { content, mtime } = await api().vault.readDoc(path)
  set((s) => ({ docs: { ...s.docs, [path]: { content, saved: content, mtime } } }))
}

export const enterVault = async (info: VaultInfo): Promise<void> => {
  set({ ...initial, settings: get().settings, vault: info })
  await refreshVault()
  try {
    const raw = localStorage.getItem(sessionKey(info.root))
    if (raw !== null) {
      const saved: Partial<Pick<State, 'tabs' | 'active' | 'mdMode' | 'expanded' | 'inspector' | 'leftPanel' | 'side' | 'recent'>> = JSON.parse(raw)
      const files = new Set(get().files)
      const tabs = (saved.tabs ?? []).filter((t) => (isViewTab(t) ? isKnownView(t) : files.has(t)))
      const side = saved.side !== undefined && saved.side !== null && files.has(saved.side) ? saved.side : null
      const panels: (LeftPanel | null)[] = ['files', 'search', 'tasks', null]
      set({
        tabs,
        active: saved.active !== undefined && saved.active !== null && tabs.includes(saved.active) ? saved.active : (tabs[0] ?? null),
        mdMode: saved.mdMode ?? 'edit',
        expanded: saved.expanded ?? {},
        inspector: saved.inspector ?? false,
        leftPanel: saved.leftPanel !== undefined && panels.includes(saved.leftPanel) ? saved.leftPanel : 'files',
        side,
        recent: (saved.recent ?? []).filter((r) => files.has(r))
      })
      await Promise.all([...tabs, ...(side === null ? [] : [side])].filter((t) => isTextKind(kindOf(t))).map((t) => loadDoc(t).catch(() => undefined)))
    }
  } catch {
    set({ tabs: [], active: null })
  }
  if (get().tabs.length === 0) {
    const first = get().files.find((f) => /welcome|readme|index|home/i.test(baseName(f)) && kindOf(f) === 'markdown')
    if (first !== undefined) await openFile(first)
  }
}

export const initApp = async (): Promise<void> => {
  const settings = await api().settings.get()
  set({ settings })
  if (settings.lastVault !== null) {
    try {
      await enterVault(await api().vault.load(settings.lastVault))
    } catch {
      set({ vault: null })
    }
  }
}

export const updateSettings = async (patch: SettingsPatch): Promise<void> => {
  set({ settings: await api().settings.update(patch) })
}

export const closeVault = (): void => {
  persistSession()
  set({ ...initial, settings: get().settings })
}

export const openFile = async (path: string, opts: { side?: boolean } = {}): Promise<void> => {
  const { tabs, docs, recent } = get()
  const toSide = opts.side === true && !isViewTab(path)
  if (toSide) {
    const previous = get().side
    if (previous !== null && previous !== path) closeSide()
    set({ side: path })
  } else set({ tabs: tabs.includes(path) ? tabs : [...tabs, path], active: path })
  if (!isViewTab(path)) set({ recent: [path, ...recent.filter((r) => r !== path)].slice(0, 30) })
  if (!isViewTab(path) && isTextKind(kindOf(path)) && docs[path] === undefined) {
    try {
      await loadDoc(path)
    } catch (err) {
      reportError(err)
    }
  }
  const parts = dirName(path).split('/').filter((p) => p !== '')
  if (parts.length > 0) {
    const expanded = { ...get().expanded }
    parts.forEach((_p, i) => (expanded[parts.slice(0, i + 1).join('/')] = true))
    set({ expanded })
  }
  persistSession()
}

export const saveNow = async (path: string): Promise<void> => {
  const timer = saveTimers.get(path)
  if (timer !== undefined) window.clearTimeout(timer)
  saveTimers.delete(path)
  const doc = get().docs[path]
  if (doc === undefined || doc.content === doc.saved) return
  const content = doc.content
  try {
    const { mtime, conflict } = await api().vault.writeText(path, content, doc.mtime)
    set((s) => {
      const current = s.docs[path]
      return current === undefined ? {} : { docs: { ...s.docs, [path]: { ...current, saved: content, mtime } } }
    })
    if (conflict !== null) {
      toast(`${baseName(path)} was changed outside Sandox while you were editing. That version was kept as “${baseName(conflict)}”.`, 'error')
      await refreshVault()
    }
  } catch (err) {
    reportError(err)
  }
}

export const saveAll = async (): Promise<void> => {
  const { docs } = get()
  await Promise.all(Object.keys(docs).filter((p) => docs[p]?.content !== docs[p]?.saved).map((p) => saveNow(p)))
}

export const setContent = (path: string, content: string): void => {
  set((s) => ({ docs: { ...s.docs, [path]: { ...s.docs[path], saved: s.docs[path]?.saved ?? '', content } } }))
  const timer = saveTimers.get(path)
  if (timer !== undefined) window.clearTimeout(timer)
  saveTimers.set(
    path,
    window.setTimeout(() => {
      void saveNow(path).then(() => (kindOf(path) === 'markdown' ? refreshVault() : undefined))
    }, 600)
  )
}

export const closeSide = (): void => {
  const { side, tabs, docs } = get()
  if (side === null) return
  void saveNow(side)
  const { [side]: closed, ...rest } = docs
  set({ side: null, docs: tabs.includes(side) && closed !== undefined ? docs : rest })
  persistSession()
}

export const closeTab = (path: string): void => {
  void saveNow(path)
  const { tabs, active, docs, side } = get()
  const i = tabs.indexOf(path)
  const next = tabs.filter((t) => t !== path)
  const { [path]: closed, ...others } = docs
  const rest = side === path && closed !== undefined ? docs : others
  set({
    tabs: next,
    docs: rest,
    active: active === path ? (next[Math.min(i, next.length - 1)] ?? null) : active
  })
  persistSession()
}

export const setActive = (path: string): void => {
  set({ active: path })
  persistSession()
}

export const setUi = (patch: Partial<Pick<State, 'mdMode' | 'leftPanel' | 'inspector' | 'focus' | 'expanded' | 'searchQuery'>>): void => {
  set(patch)
  persistSession()
}

export const handleExternalChanges = async (paths: string[]): Promise<void> => {
  await refreshVault()
  const { docs, revisions } = get()
  const bumped = { ...revisions }
  for (const p of paths) bumped[p] = (bumped[p] ?? 0) + 1
  set({ revisions: bumped })
  await Promise.all(
    paths.map(async (p) => {
      const doc = docs[p]
      if (doc === undefined) return
      try {
        const disk = await api().vault.readDoc(p)
        const current = get().docs[p]
        if (current === undefined) return
        // NOTE: a note with unsaved edits is left alone; if the disk version really differs, the next save keeps it as a conflicted copy
        if (current.content !== current.saved) {
          if (disk.content === current.saved) set((s) => ({ docs: { ...s.docs, [p]: { ...current, content: s.docs[p]?.content ?? current.content, mtime: disk.mtime } } }))
          return
        }
        set((s) => ({ docs: { ...s.docs, [p]: { content: disk.content, saved: disk.content, mtime: disk.mtime } } }))
      } catch {
        return
      }
    })
  )
}

export const uniquePath = async (dir: string, name: string, ext: string): Promise<string> => {
  for (let i = 0; ; i++) {
    const candidate = joinPath(dir, `${name}${i === 0 ? '' : ` ${i}`}${ext}`)
    if (!(await api().vault.exists(candidate))) return candidate
  }
}

export const createNote = async (dir = ''): Promise<void> => {
  const name = await askInput({ title: 'New note', label: dir === '' ? 'In vault root' : `In ${dir}`, value: 'Untitled', confirm: 'Create' })
  if (name === null || name.trim() === '') return
  const hasExt = /\.[a-z0-9]{1,6}$/i.test(name.trim())
  const path = await uniquePath(dir, hasExt ? name.trim().replace(/\.[^.]+$/, '') : name.trim(), hasExt ? name.trim().slice(name.trim().lastIndexOf('.')) : '.md')
  const initialContent = kindOf(path) === 'markdown' ? `# ${baseName(path).replace(/\.[^.]+$/, '')}\n\n` : kindOf(path) === 'json' ? '{\n  \n}\n' : ''
  try {
    await api().vault.writeText(path, initialContent)
    await refreshVault()
    await openFile(path)
  } catch (err) {
    reportError(err)
  }
}

export const createFolder = async (dir = ''): Promise<void> => {
  const name = await askInput({ title: 'New folder', label: dir === '' ? 'In vault root' : `In ${dir}`, value: 'New folder', confirm: 'Create' })
  if (name === null || name.trim() === '') return
  try {
    const path = joinPath(dir, name.trim())
    await api().vault.mkdir(path)
    set((s) => ({ expanded: { ...s.expanded, [path]: true, ...(dir === '' ? {} : { [dir]: true }) } }))
    await refreshVault()
  } catch (err) {
    reportError(err)
  }
}

const remapKeys = <T,>(record: Record<string, T>, from: string, to: string): Record<string, T> =>
  Object.fromEntries(
    Object.entries(record).map(([k, v]) => [k === from ? to : k.startsWith(`${from}/`) ? to + k.slice(from.length) : k, v])
  )

export const renamePath = async (from: string, to: string): Promise<void> => {
  if (from === to) return
  await saveAll()
  try {
    const rewritten = await api().vault.rename(from, to)
    const remap = (p: string): string => (p === from ? to : p.startsWith(`${from}/`) ? to + p.slice(from.length) : p)
    set((s) => ({
      tabs: s.tabs.map(remap),
      side: s.side === null ? null : remap(s.side),
      recent: s.recent.map(remap),
      active: s.active === null ? null : remap(s.active),
      docs: remapKeys(s.docs, from, to),
      expanded: remapKeys(s.expanded, from, to)
    }))
    await refreshVault()
    await Promise.all(rewritten.filter((p) => get().docs[p] !== undefined).map((p) => loadDoc(p).catch(() => undefined)))
    if (rewritten.length > 0) toast(`Updated links in ${rewritten.length} note${rewritten.length === 1 ? '' : 's'}`, 'success')
    persistSession()
  } catch (err) {
    reportError(err)
  }
}

export const promptRename = async (path: string): Promise<void> => {
  const name = await askInput({ title: 'Rename', value: baseName(path), confirm: 'Rename', selectStem: true })
  if (name === null || name.trim() === '' || name.trim() === baseName(path)) return
  await renamePath(path, joinPath(dirName(path), name.trim()))
}

export const deletePath = async (path: string, isDir: boolean): Promise<void> => {
  const ok = await askConfirm({
    title: `Move ${isDir ? 'folder' : 'file'} to Trash?`,
    message: `“${baseName(path)}”${isDir ? ' and everything inside it' : ''} will be moved to the system Trash.`,
    confirm: 'Move to Trash',
    danger: true
  })
  if (!ok) return
  try {
    await api().vault.trash(path)
    get()
      .tabs.filter((t) => t === path || t.startsWith(`${path}/`))
      .forEach((t) => {
        const timer = saveTimers.get(t)
        if (timer !== undefined) window.clearTimeout(timer)
        saveTimers.delete(t)
        set((s) => ({ docs: { ...s.docs, [t]: { content: '', saved: '' } } }))
        closeTab(t)
      })
    const side = get().side
    if (side !== null && (side === path || side.startsWith(`${path}/`))) {
      set((s) => ({ docs: { ...s.docs, [side]: { content: '', saved: '' } } }))
      closeSide()
    }
    set((s) => ({ recent: s.recent.filter((r) => r !== path && !r.startsWith(`${path}/`)) }))
    await refreshVault()
  } catch (err) {
    reportError(err)
  }
}

export const readForContext = async (path: string): Promise<string> => {
  const doc = get().docs[path]
  return doc !== undefined ? doc.content : api().vault.readText(path)
}

export const ensureDoc = async (path: string, fallback: () => string): Promise<void> => {
  if (get().docs[path] !== undefined) return
  if (!(await api().vault.exists(path))) {
    await api().vault.writeText(path, fallback())
    await refreshVault()
  }
  if (get().docs[path] === undefined) await loadDoc(path)
}

export const editText = async (path: string, edit: (src: string) => string): Promise<void> => {
  const doc = get().docs[path]
  if (doc !== undefined) {
    setContent(path, edit(doc.content))
    return
  }
  await api().vault.writeText(path, edit(await api().vault.readText(path)))
  await refreshVault()
}

export const toggleTaskLine = (path: string, line: number): Promise<void> =>
  editText(path, (src) =>
    src
      .split('\n')
      .map((l, i) => (i === line ? l.replace(/\[([ xX])\]/, (_m, c: string) => (c === ' ' ? '[x]' : '[ ]')) : l))
      .join('\n')
  ).catch(reportError)

export const importInto = async (dir: string, paths?: string[]): Promise<void> => {
  try {
    const added = paths === undefined ? await api().vault.importDialog(dir) : await api().vault.importPaths(paths, dir)
    if (added.length === 0) return
    await refreshVault()
    toast(`Added ${added.length} file${added.length === 1 ? '' : 's'} to ${dir === '' ? 'the vault' : dir}`, 'success')
    if (added.length === 1 && added[0] !== undefined) await openFile(added[0])
  } catch (err) {
    reportError(err)
  }
}


let jumpId = 0

export const jumpTo = (target: Omit<Jump, 'n'>): void => set({ jump: { ...target, n: ++jumpId } })

export const openPalette = (query = ''): void => set({ palette: { query } })
