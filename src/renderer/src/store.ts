import { applyPatch, structuredPatch } from 'diff'
import { create } from 'zustand'
import { toggleTaskAt } from '@shared/tasks'
import type { FileMeta, NoteIndexEntry, Settings, SettingsPatch, TreeNode, VaultInfo } from '@shared/types'
import { baseName, dirName, flattenFiles, isKnownView, isTextKind, isViewTab, joinPath, kindOf, linkNameFor, setAliases, stem, withNoteExt } from './lib/files'

export interface Doc {
  content: string
  saved: string
  version?: string
  readOnly?: boolean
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
  ask: boolean
  versionsOf: string | null
  trail: string[]
  trailAt: number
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
  capture: false,
  ask: false,
  versionsOf: null,
  trail: [],
  trailAt: -1
}

export const useStore = create<State>()(() => initial)

const set = useStore.setState
const get = useStore.getState
const api = (): typeof window.sandox => window.sandox

const saveTimers = new Map<string, number>()
const saving = new Map<string, Promise<void>>()
const failing = new Set<string>()
let toastId = 0

const sessionKey = (root: string): string => `sandox.session:${root}`

const persistSession = (): void => {
  const { vault, tabs, active, mdMode, expanded, inspector, ask, leftPanel, side, recent } = get()
  if (vault === null) return
  try {
    localStorage.setItem(sessionKey(vault.root), JSON.stringify({ tabs, active, mdMode, expanded, inspector, ask, leftPanel, side, recent }))
  } catch {
    return
  }
}

export const toast = (message: string, tone: Toast['tone'] = 'info'): void => {
  const id = ++toastId
  set((s) => ({ toasts: [...s.toasts, { id, message, tone }] }))
  window.setTimeout(() => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), tone === 'error' ? 6000 : 3200)
}

// Errors from the main process arrive wrapped in technical text; this leaves what a person can act on.
const messageOf = (err: unknown): string => {
  const text = (err instanceof Error ? err.message : String(err)).replace(/^Error invoking remote method '[^']+': (?:\w*Error: )?/, '')
  if (/\b(EACCES|EPERM|EROFS)\b/.test(text)) return 'Sandox is not allowed to write there. Check the permissions of the folder.'
  if (/\bENOSPC\b/.test(text)) return 'The disk is full.'
  if (/\bENOENT\b/.test(text)) return 'The file or folder is no longer there.'
  return text
}

export const reportError = (err: unknown): void => toast(messageOf(err), 'error')

export const askInput = (req: Omit<PromptRequest, 'resolve'>): Promise<string | null> =>
  new Promise((resolve) => set({ prompt: { ...req, resolve } }))

export const askConfirm = (req: Omit<ConfirmRequest, 'resolve'>): Promise<boolean> =>
  new Promise((resolve) => set({ confirmBox: { ...req, resolve } }))

export const openMenu = (x: number, y: number, items: MenuItem[]): void => set({ menu: { x, y, items } })

const aliasesOf = (index: NoteIndexEntry[]): Record<string, string> => {
  const aliases: Record<string, string> = {}
  for (const entry of index) for (const alias of entry.aliases) aliases[alias.toLowerCase()] ??= entry.path
  return aliases
}

const sameList = (a: string[], b: string[]): boolean => a.length === b.length && a.every((v, i) => v === b[i])

let lastScan = 0

// NOTE: lists that did not change keep their identity, so a refresh does not redraw every open note, graph and list
export const refreshVault = async (rescan = false): Promise<void> => {
  const root = get().vault?.root
  const { tree, index, meta } = await api().vault.snapshot(rescan)
  if (get().vault?.root !== root) return
  lastScan = Date.now()
  const { files: oldFiles, index: oldIndex } = get()
  const known = new Map(oldIndex.map((e) => [e.path, e]))
  const kept = index.map((e) => {
    const old = known.get(e.path)
    return old !== undefined && JSON.stringify(old) === JSON.stringify(e) ? old : e
  })
  const nextIndex = kept.length === oldIndex.length && kept.every((e, i) => e === oldIndex[i]) ? oldIndex : kept
  const found = flattenFiles(tree)
  const aliases = aliasesOf(nextIndex)
  const files = sameList(found, oldFiles) && JSON.stringify(aliasesOf(oldIndex)) === JSON.stringify(aliases) ? oldFiles : found
  setAliases(files, aliases)
  set({ tree, index: nextIndex, files, meta: Object.fromEntries(meta.map((m) => [m.path, m])) })
}

export const rescanIfStale = async (): Promise<void> => {
  if (get().vault !== null && Date.now() - lastScan > 60_000) await refreshVault(true)
}

// Brings the index up to date after one note was saved, without reading the whole vault again.
const refreshEntry = async (path: string): Promise<void> => {
  const root = get().vault?.root
  const update = await api().vault.entry(path)
  if (get().vault?.root !== root) return
  if (update === null) return refreshVault()
  const { index, files, meta } = get()
  const { note } = update
  const old = index.find((e) => e.path === path)
  const patch: Partial<State> = { meta: { ...meta, [path]: update.meta } }
  if (note !== null && JSON.stringify(old) !== JSON.stringify(note)) {
    patch.index = index.map((e) => (e.path === path ? note : e))
    if (!sameList(old?.aliases ?? [], note.aliases)) {
      patch.files = [...files]
      setAliases(patch.files, aliasesOf(patch.index))
    }
  }
  set(patch)
}

export const loadDoc = async (path: string): Promise<void> => {
  // NOTE: a save that is still on its way must land first, or the text from before it would be read back
  await saving.get(path)
  const { content, version, readOnly } = await api().vault.readDoc(path)
  set((s) => ({ docs: { ...s.docs, [path]: { content, saved: content, version, readOnly } } }))
  if (readOnly) toast(`${baseName(path)} is not UTF-8 text. It opens read-only so it cannot be damaged.`)
}

export const enterVault = async (info: VaultInfo): Promise<void> => {
  set({ ...initial, settings: get().settings, vault: info })
  await refreshVault()
  try {
    const raw = localStorage.getItem(sessionKey(info.root))
    if (raw !== null) {
      const saved: Partial<Pick<State, 'tabs' | 'active' | 'mdMode' | 'expanded' | 'inspector' | 'ask' | 'leftPanel' | 'side' | 'recent'>> = JSON.parse(raw)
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
        ask: saved.ask ?? false,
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
  const { active } = get()
  if (active !== null) visit(active)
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

export const closeVault = async (): Promise<void> => {
  const unsaved = await saveAll()
  if (
    unsaved.length > 0 &&
    !(await askConfirm({ title: 'Some notes are not saved', message: `${unsaved.map(baseName).join(', ')} could not be written to disk. Switching vaults now loses those edits.`, confirm: 'Switch anyway', danger: true }))
  )
    return
  persistSession()
  saveTimers.forEach((timer) => window.clearTimeout(timer))
  saveTimers.clear()
  set({ ...initial, settings: get().settings })
}

// Remembers which files were looked at, in order, so Back and Forward work across tabs.
const visit = (path: string): void =>
  set((s) => {
    if (s.trail[s.trailAt] === path) return {}
    const trail = [...s.trail.slice(0, s.trailAt + 1), path].slice(-60)
    return { trail, trailAt: trail.length - 1 }
  })

export const travel = async (direction: 1 | -1): Promise<void> => {
  const { trail, trailAt, files } = get()
  for (let at = trailAt + direction; at >= 0 && at < trail.length; at += direction) {
    const path = trail[at] as string
    if (!isViewTab(path) && !files.includes(path)) continue
    set({ trailAt: at })
    await openFile(path)
    return
  }
}

export const openFile = async (path: string, opts: { side?: boolean } = {}): Promise<void> => {
  const { tabs, docs, recent } = get()
  const toSide = opts.side === true && !isViewTab(path)
  if (toSide) {
    const previous = get().side
    if (previous !== null && previous !== path) closeSide()
    set({ side: path })
  } else {
    set({ tabs: tabs.includes(path) ? tabs : [...tabs, path], active: path })
    visit(path)
  }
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

const isDirty = (path: string): boolean => {
  const doc = get().docs[path]
  return doc !== undefined && doc.content !== doc.saved
}

const writeDoc = async (path: string, keep: boolean): Promise<void> => {
  const doc = get().docs[path]
  if (doc === undefined || doc.readOnly === true || doc.content === doc.saved) return
  const content = doc.content
  try {
    const { version, conflict } = await api().vault.writeText(path, content, doc.version, keep)
    failing.delete(path)
    set((s) => {
      const current = s.docs[path]
      return current === undefined ? {} : { docs: { ...s.docs, [path]: { ...current, saved: content, version } } }
    })
    if (conflict !== null) {
      toast(`${baseName(path)} was changed outside Sandox while you were editing. That version was kept as “${baseName(conflict)}”.`, 'error')
    }
    // NOTE: every way of saving ends here, so tasks, links and search follow no matter whether it was the timer, ⌘S, a closed tab or a quick capture
    void (conflict !== null ? refreshVault() : refreshEntry(path)).catch(reportError)
  } catch (err) {
    // NOTE: the text stays in the editor and is tried again until it is on disk; the message is shown once, not on every try
    if (!failing.has(path)) toast(`${baseName(path)} is not saved yet. ${messageOf(err)}`, 'error')
    failing.add(path)
    scheduleSave(path, 5000)
  }
}

// Saves of one file run one after the other, each starting from the version the last one produced. Resolves to false when the text is still not on disk.
export const saveNow = async (path: string, keep = false): Promise<boolean> => {
  const timer = saveTimers.get(path)
  if (timer !== undefined) window.clearTimeout(timer)
  saveTimers.delete(path)
  const job = (saving.get(path) ?? Promise.resolve()).then(() => writeDoc(path, keep))
  saving.set(path, job)
  await job
  if (saving.get(path) === job) saving.delete(path)
  return !isDirty(path)
}

const scheduleSave = (path: string, wait: number): void => {
  const timer = saveTimers.get(path)
  if (timer !== undefined) window.clearTimeout(timer)
  saveTimers.set(
    path,
    window.setTimeout(() => void saveNow(path), wait)
  )
}

// Returns the files that could not be saved.
export const saveAll = async (): Promise<string[]> => {
  const dirty = Object.keys(get().docs).filter((p) => isDirty(p) || saving.has(p))
  await Promise.all(dirty.map((p) => saveNow(p)))
  return dirty.filter((p) => isDirty(p) && get().docs[p]?.readOnly !== true)
}

export const setContent = (path: string, content: string): void => {
  const doc = get().docs[path]
  if (doc?.readOnly === true || doc?.content === content) return
  set((s) => ({ docs: { ...s.docs, [path]: { ...s.docs[path], saved: s.docs[path]?.saved ?? '', content } } }))
  scheduleSave(path, 600)
}

const settled = async (path: string): Promise<boolean> => {
  if (!isDirty(path) || (await saveNow(path))) return true
  toast(`${baseName(path)} stays open because it could not be saved yet.`, 'error')
  return false
}

export const closeSide = async (): Promise<void> => {
  const closing = get().side
  if (closing === null || !(await settled(closing))) return
  set((s) => {
    if (s.side !== closing) return {}
    const { [closing]: _closed, ...rest } = s.docs
    return { side: null, docs: s.tabs.includes(closing) ? s.docs : rest }
  })
  persistSession()
}

export const closeTab = async (path: string): Promise<void> => {
  if (!(await settled(path))) return
  set((s) => {
    const i = s.tabs.indexOf(path)
    const tabs = s.tabs.filter((t) => t !== path)
    const { [path]: _closed, ...rest } = s.docs
    return { tabs, docs: s.side === path ? s.docs : rest, active: s.active === path ? (tabs[Math.min(i, tabs.length - 1)] ?? null) : s.active }
  })
  const { active } = get()
  if (active !== null) visit(active)
  persistSession()
}

export const setActive = (path: string): void => {
  set({ active: path })
  visit(path)
  persistSession()
}

export const setUi = (patch: Partial<Pick<State, 'mdMode' | 'leftPanel' | 'inspector' | 'ask' | 'focus' | 'expanded' | 'searchQuery'>>): void => {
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
        if (current.content === current.saved) {
          set((s) => ({ docs: { ...s.docs, [p]: { content: disk.content, saved: disk.content, version: disk.version, readOnly: disk.readOnly } } }))
          return
        }
        if (disk.content === current.saved || disk.readOnly) return
        // NOTE: when both sides changed different lines, the outside change is folded into what is being typed. When they touch the same lines nothing is guessed: the next save keeps the other version as a conflicted copy
        const merged = applyPatch(current.content, structuredPatch('', '', current.saved, disk.content))
        if (merged === false) return
        set((s) => ({ docs: { ...s.docs, [p]: { content: merged, saved: disk.content, version: disk.version } } }))
        scheduleSave(p, 600)
      } catch {
        return
      }
    })
  )
}

// Creates a file under the first free name and never touches one that is already there.
export const createFree = async (dir: string, name: string, content: (path: string) => string): Promise<string> => {
  const full = withNoteExt(name.trim())
  const dot = full.lastIndexOf('.')
  for (let i = 0; ; i++) {
    const path = joinPath(dir, `${full.slice(0, dot)}${i === 0 ? '' : ` ${i}`}${full.slice(dot)}`)
    if (await api().vault.createText(path, content(path))) return path
  }
}

export const starterText = (path: string): string => (kindOf(path) === 'markdown' ? `# ${stem(path)}\n\n` : kindOf(path) === 'json' ? '{\n  \n}\n' : '')

export const createNote = async (dir = ''): Promise<void> => {
  const name = await askInput({ title: 'New note', label: dir === '' ? 'In vault root' : `In ${dir}`, value: 'Untitled', confirm: 'Create' })
  if (name === null || name.trim() === '') return
  try {
    const path = await createFree(dir, name, starterText)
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
  try {
    if ((await saveAll()).length > 0) throw new Error('Some open notes could not be saved, so nothing was renamed')
    const rewritten = await api().vault.rename(from, to)
    const remap = (p: string): string => (p === from ? to : p.startsWith(`${from}/`) ? to + p.slice(from.length) : p)
    set((s) => ({
      tabs: s.tabs.map(remap),
      side: s.side === null ? null : remap(s.side),
      recent: s.recent.map(remap),
      active: s.active === null ? null : remap(s.active),
      trail: s.trail.map(remap),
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
  const inside = (p: string): boolean => p === path || p.startsWith(`${path}/`)
  try {
    // NOTE: the last edits go to the Trash with the file, and no save is left waiting that would bring the file back
    await Promise.all(Object.keys(get().docs).filter(inside).map((p) => saveNow(p)))
    await api().vault.trash(path)
    Object.keys(get().docs).filter(inside).forEach((p) => {
      window.clearTimeout(saveTimers.get(p))
      saveTimers.delete(p)
    })
    set((s) => {
      const tabs = s.tabs.filter((t) => !inside(t))
      return {
        tabs,
        side: s.side !== null && inside(s.side) ? null : s.side,
        active: s.active !== null && inside(s.active) ? (tabs[Math.min(s.tabs.indexOf(s.active), tabs.length - 1)] ?? null) : s.active,
        docs: Object.fromEntries(Object.entries(s.docs).filter(([p]) => !inside(p))),
        recent: s.recent.filter((r) => !inside(r))
      }
    })
    persistSession()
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
  if (await api().vault.createText(path, fallback())) await refreshVault()
  if (get().docs[path] === undefined) await loadDoc(path)
}

export const editText = async (path: string, edit: (src: string) => string): Promise<void> => {
  const doc = get().docs[path]
  if (doc !== undefined) {
    setContent(path, edit(doc.content))
    return
  }
  const { content, version } = await api().vault.readDoc(path)
  await api().vault.writeText(path, edit(content), version)
  await refreshEntry(path)
}

export const toggleTaskLine = (path: string, line: number, text?: string): Promise<void> => editText(path, (src) => toggleTaskAt(src, line, text)).catch(reportError)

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


// Brings pasted or dropped files into the attachments folder and returns the names to link to them by.
export const importedLinks = async (files: File[]): Promise<string[]> => {
  const { settings } = get()
  const names: string[] = []
  try {
    for (const file of files) {
      const source = api().vault.pathForFile(file)
      if (source !== '') {
        const [added] = await api().vault.importPaths([source], settings?.attachments ?? '')
        if (added === undefined) continue
        await refreshVault()
        names.push(linkNameFor(added, get().files))
      } else {
        const now = new Date()
        const stamp = `${now.toLocaleDateString('sv')} ${now.toLocaleTimeString('sv').replaceAll(':', '')}`
        const name = file.name === '' || /^image\.\w+$/.test(file.name) ? `Pasted image ${stamp}.${file.type.split('/')[1]?.replace('jpeg', 'jpg') ?? 'png'}` : file.name
        names.push(await api().vault.attach(name, new Uint8Array(await file.arrayBuffer())))
      }
    }
    await refreshVault()
  } catch (err) {
    reportError(err)
  }
  return names
}

let jumpId = 0

export const jumpTo = (target: Omit<Jump, 'n'>): void => set({ jump: { ...target, n: ++jumpId } })

export const openPalette = (query = ''): void => set({ palette: { query } })
