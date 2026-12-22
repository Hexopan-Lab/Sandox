import { THEMES, themeById } from '@shared/themes'
import { insertAtCursor } from '../components/Editor'
import {
  closeSide,
  closeTab,
  closeVault,
  createFolder,
  createNote,
  ensureDoc,
  deletePath,
  importInto,
  openFile,
  openPalette,
  promptRename,
  reportError,
  saveNow,
  setActive,
  setUi,
  toast,
  travel,
  updateSettings,
  useStore
} from '../store'
import { dirName, GRAPH_TAB, isTextKind, isViewTab, kindOf, LIBRARY_TAB, linkNameFor, MAP_TAB } from './files'
import { INBOX } from './capture'
import { timestampLink } from './links'
import { currentMedia, nextTrack, nudgeAudio, previousTrack, toggleMedia, usePlayer } from './player'

export const isMac = window.sandox.platform === 'darwin'

export interface Command {
  id: string
  title: string
  group: 'Go' | 'Create' | 'View' | 'File' | 'Media' | 'App' | 'Theme'
  key?: string
  shift?: boolean
  alt?: boolean
  when?: () => boolean
  run: () => void
}

const st = (): ReturnType<typeof useStore.getState> => useStore.getState()

const activeFile = (): string | null => {
  const { active } = st()
  return active === null || isViewTab(active) ? null : active
}

const activeFolder = (): string => {
  const file = activeFile()
  return file === null ? '' : dirName(file)
}

const hasFile = (): boolean => activeFile() !== null

const withFile = (fn: (path: string) => void) => (): void => {
  const file = activeFile()
  if (file !== null) fn(file)
}

export const newNoteInActiveFolder = (): Promise<void> => createNote(activeFolder())

export const cycleMode = (): void => {
  const { mdMode } = st()
  setUi({ mdMode: mdMode === 'edit' ? 'preview' : mdMode === 'preview' ? 'split' : 'edit' })
}

export const moveToSide = (): void => {
  const { active, tabs } = st()
  if (active === null || isViewTab(active)) return
  void openFile(active, { side: true }).then(() => {
    if (tabs.length > 1) void closeTab(active)
  })
}

export const swapPanes = (): void => {
  const { active, side } = st()
  if (side === null || active === null || isViewTab(active)) return
  useStore.setState((s) => ({ side: active, tabs: s.tabs.map((t) => (t === active ? side : t)).filter((t, i, all) => all.indexOf(t) === i), active: side }))
}

export const stampTime = (): void => {
  const link = timestampLink()
  if (link === null) {
    toast('Nothing is playing')
    return
  }
  const { active, side } = st()
  for (const path of [active, side]) if (path !== null && kindOf(path) === 'markdown' && insertAtCursor(path, `${link} `)) return
  void navigator.clipboard.writeText(link).then(() => toast('Timestamp copied. Open a note in edit mode to stamp it directly.'))
}

const stepTab = (direction: 1 | -1): void => {
  const { tabs, active } = st()
  if (tabs.length < 2 || active === null) return
  const next = tabs[(tabs.indexOf(active) + direction + tabs.length) % tabs.length]
  if (next !== undefined) setActive(next)
}

const toggleTheme = (): void => {
  const current = st().settings?.theme ?? 'dark'
  const dark = current === 'system' ? window.matchMedia('(prefers-color-scheme: dark)').matches : themeById(current).base === 'dark'
  void updateSettings({ theme: dark ? 'light' : 'dark' })
}

export const openInbox = (): void => void ensureDoc(INBOX, () => '# Inbox\n\n').then(() => openFile(INBOX)).catch(reportError)

export const COMMANDS: Command[] = [
  { id: 'palette', title: 'Find anything', group: 'Go', key: 'k', run: () => openPalette() },
  { id: 'commands', title: 'Run a command', group: 'Go', key: 'p', shift: true, run: () => openPalette('>') },
  { id: 'ask', title: 'Ask your vault', group: 'Go', key: 'j', run: () => setUi({ ask: !st().ask, focus: false }) },
  { id: 'back-in-history', title: 'Back', group: 'Go', key: 'arrowleft', alt: true, run: () => void travel(-1) },
  { id: 'forward-in-history', title: 'Forward', group: 'Go', key: 'arrowright', alt: true, run: () => void travel(1) },
  { id: 'home', title: 'Home', group: 'Go', run: () => useStore.setState({ active: null }) },
  { id: 'inbox', title: 'Open Inbox', group: 'Go', run: openInbox },
  { id: 'search', title: 'Search in all files', group: 'Go', key: 'f', shift: true, run: () => setUi({ leftPanel: 'search', focus: false }) },
  { id: 'library', title: 'Library', group: 'Go', key: 'l', shift: true, run: () => void openFile(LIBRARY_TAB) },
  { id: 'graph', title: 'Link graph', group: 'Go', key: 'g', run: () => void openFile(GRAPH_TAB) },
  { id: 'map', title: 'Knowledge map', group: 'Go', key: 'm', shift: true, run: () => void openFile(MAP_TAB) },
  { id: 'next-tab', title: 'Next tab', group: 'Go', key: ']', shift: true, run: () => stepTab(1) },
  { id: 'prev-tab', title: 'Previous tab', group: 'Go', key: '[', shift: true, run: () => stepTab(-1) },

  { id: 'new-note', title: 'New note', group: 'Create', key: 'n', run: () => void newNoteInActiveFolder() },
  { id: 'capture', title: 'Quick capture to Inbox', group: 'Create', key: 'n', shift: true, run: () => useStore.setState({ capture: true }) },
  { id: 'new-folder', title: 'New folder', group: 'Create', run: () => void createFolder(activeFolder()) },
  { id: 'import', title: 'Add files to the vault', group: 'Create', run: () => void importInto(activeFolder()) },

  { id: 'sidebar', title: 'Toggle sidebar', group: 'View', key: '\\', run: () => setUi({ leftPanel: st().leftPanel === null ? 'files' : null }) },
  { id: 'inspector', title: 'Toggle outline and links', group: 'View', key: 'i', shift: true, run: () => (st().ask ? setUi({ ask: false, inspector: true }) : setUi({ inspector: !st().inspector })) },
  { id: 'live', title: 'Switch live preview and plain Markdown', group: 'View', run: () => void updateSettings({ livePreview: !(st().settings?.livePreview ?? true) }) },
  { id: 'focus', title: 'Focus mode', group: 'View', key: '.', run: () => setUi({ focus: !st().focus }) },
  { id: 'mode', title: 'Switch between write, split and read', group: 'View', key: 'e', when: () => ['markdown', 'tex'].includes(kindOf(activeFile() ?? '')), run: cycleMode },
  { id: 'beside', title: 'Move this file to the side pane', group: 'View', key: '\\', shift: true, when: hasFile, run: moveToSide },
  { id: 'swap', title: 'Swap panes', group: 'View', when: () => st().side !== null, run: swapPanes },
  { id: 'close-side', title: 'Close side pane', group: 'View', when: () => st().side !== null, run: () => void closeSide() },

  { id: 'save', title: 'Save now', group: 'File', key: 's', when: hasFile, run: withFile((p) => void saveNow(p)) },
  { id: 'close', title: 'Close tab', group: 'File', key: 'w', run: () => (st().active === null ? window.close() : void closeTab(st().active ?? '')) },
  { id: 'history', title: 'Version history', group: 'File', when: () => isTextKind(kindOf(activeFile() ?? '')), run: withFile((p) => useStore.setState({ versionsOf: p })) },
  { id: 'copy-link', title: 'Copy link to file', group: 'File', when: hasFile, run: withFile((p) => void navigator.clipboard.writeText(`[[${linkNameFor(p, st().files)}]]`).then(() => toast('Link copied'))) },
  { id: 'rename', title: 'Rename file', group: 'File', when: hasFile, run: withFile((p) => void promptRename(p)) },
  { id: 'copy-path', title: 'Copy file path', group: 'File', when: hasFile, run: withFile((p) => void navigator.clipboard.writeText(p).then(() => toast('Path copied'))) },
  { id: 'reveal', title: 'Reveal in folder', group: 'File', when: hasFile, run: withFile((p) => void window.sandox.vault.reveal(p)) },
  { id: 'external', title: 'Open in default app', group: 'File', when: hasFile, run: withFile((p) => void window.sandox.vault.openExternal(p).catch(reportError)) },
  { id: 'compile', title: 'Compile LaTeX to PDF', group: 'File', key: 'b', when: () => kindOf(activeFile() ?? '') === 'tex', run: () => window.dispatchEvent(new CustomEvent('sandox:compile')) },
  { id: 'trash', title: 'Move file to Trash', group: 'File', when: hasFile, run: withFile((p) => void deletePath(p, false)) },

  { id: 'play', title: 'Play or pause', group: 'Media', key: ' ', shift: true, when: () => currentMedia() !== null, run: toggleMedia },
  { id: 'stamp', title: 'Insert timestamp of what is playing', group: 'Media', key: 't', shift: true, when: () => currentMedia() !== null, run: stampTime },
  { id: 'back', title: 'Back 15 seconds', group: 'Media', when: () => usePlayer.getState().path !== null, run: () => nudgeAudio(-15) },
  { id: 'forward', title: 'Forward 15 seconds', group: 'Media', when: () => usePlayer.getState().path !== null, run: () => nudgeAudio(15) },
  { id: 'next-track', title: 'Next track', group: 'Media', when: () => usePlayer.getState().path !== null, run: nextTrack },
  { id: 'prev-track', title: 'Previous track', group: 'Media', when: () => usePlayer.getState().path !== null, run: previousTrack },

  { id: 'settings', title: 'Settings', group: 'App', key: ',', run: () => useStore.setState({ settingsOpen: true }) },
  { id: 'theme', title: 'Switch between light and dark', group: 'App', run: toggleTheme },
  { id: 'vault', title: 'Switch vault', group: 'App', run: () => void closeVault() },
  { id: 'export-graph', title: 'Export knowledge graph as JSON', group: 'App', run: () => void window.sandox.vault.exportGraph().then((path) => { toast(`Graph saved to ${path}`, 'success'); void window.sandox.vault.reveal(path) }, reportError) },
  ...THEMES.map((t): Command => ({ id: `theme:${t.id}`, title: `Theme: ${t.name}`, group: 'Theme', run: () => void updateSettings({ theme: t.id }) }))
]

export const keysOf = (c: Command): string | null =>
  c.key === undefined ? null : `${isMac ? '⌘' : 'Ctrl '}${c.alt === true ? (isMac ? '⌥' : 'Alt ') : ''}${c.shift === true ? (isMac ? '⇧' : 'Shift ') : ''}${({ ' ': 'Space', arrowleft: '←', arrowright: '→' })[c.key] ?? c.key.toUpperCase()}`

export const available = (): Command[] => COMMANDS.filter((c) => c.when === undefined || c.when())

export const handleShortcut = (e: KeyboardEvent): boolean => {
  // NOTE: a key the editor already used (bold, find next, move line) must not also run an app command
  if (e.defaultPrevented || !(isMac ? e.metaKey : e.ctrlKey) || st().vault === null || st().prompt !== null || st().confirmBox !== null) return false
  const key = e.key.toLowerCase()
  const shifted: Record<string, string> = { '{': '[', '}': ']', '|': '\\', '>': '.', '<': ',' }
  const k = shifted[key] ?? key
  if ((k === 'p' || k === 'o') && !e.shiftKey && !e.altKey) {
    openPalette()
    return true
  }
  if (/^[1-9]$/.test(k) && !e.shiftKey && !e.altKey) {
    const { tabs } = st()
    const tab = tabs[k === '9' ? tabs.length - 1 : Number(k) - 1]
    if (tab === undefined) return false
    setActive(tab)
    return true
  }
  const command = COMMANDS.find((c) => c.key === k && (c.shift === true) === e.shiftKey && (c.alt === true) === e.altKey && (c.when === undefined || c.when()))
  if (command === undefined) return false
  command.run()
  return true
}

// Runs a command chosen from the menu bar.
export const runCommand = (id: string): void => {
  const command = COMMANDS.find((c) => c.id === id)
  if (command === undefined || (st().vault === null && id !== 'settings' && id !== 'close')) return
  if (command.when === undefined || command.when()) command.run()
}
