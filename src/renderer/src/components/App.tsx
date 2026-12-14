import {
  ArrowLeftRight,
  Columns2,
  Eye,
  FolderOpen,
  Inbox,
  LibraryBig,
  MoreHorizontal,
  NotebookPen,
  Orbit,
  PanelLeft,
  PanelRight,
  PenLine,
  Plus,
  Search,
  WandSparkles,
  Waypoints,
  X
} from 'lucide-react'
import { useEffect, useRef, useState, type MouseEvent } from 'react'
import { resolveTheme } from '@shared/themes'
import { useAppIconUrl } from '../lib/appIcons'
import { cycleMode, handleShortcut, isMac, moveToSide, newNoteInActiveFolder, openInbox, swapPanes } from '../lib/commands'
import { baseName, dirName, GRAPH_TAB, isViewTab, kindOf, LIBRARY_TAB, MAP_TAB, stem } from '../lib/files'
import { openByUser } from '../lib/links'
import { stopAudio } from '../lib/player'
import {
  closeSide,
  closeTab,
  createFolder,
  enterVault,
  handleExternalChanges,
  importInto,
  initApp,
  openFile,
  openMenu,
  openPalette,
  reportError,
  saveAll,
  setActive,
  setContent,
  setUi,
  useStore,
  type MdMode,
  type MenuItem
} from '../store'
import { QuickCapture } from './Capture'
import { ErrorBoundary } from './ErrorBoundary'
import { CodeView, CsvView, DocxView, ImageView, OtherView, PdfView, TexView } from './FileViews'
import { GraphView } from './GraphView'
import { Inspector } from './Inspector'
import { LibraryView } from './LibraryView'
import { MapView } from './MapView'
import { MarkdownView } from './MarkdownView'
import { AudioView, VideoView } from './Media'
import { ConfirmDialog, ContextMenu, PromptDialog, SettingsModal, Toasts } from './Overlays'
import { Palette } from './Palette'
import { fileMenu, FileIcon, Sidebar } from './Sidebar'

const mod = isMac ? '⌘' : 'Ctrl '

const Welcome = (): React.JSX.Element => {
  const settings = useStore((s) => s.settings)
  const icon = useAppIconUrl()
  const open = async (fn: () => Promise<{ root: string; name: string } | null>): Promise<void> => {
    try {
      const info = await fn()
      if (info !== null) await enterVault(info)
    } catch (err) {
      reportError(err)
    }
  }
  return (
    <div className="welcome">
      <div className="drag-strip" />
      <div className="welcome-card">
        <img src={icon} className="welcome-logo" alt="" />
        <h1>Sandox</h1>
        <p className="muted">One quiet place for your notes, PDFs, video, music and LaTeX. Plain files on your disk.</p>
        <div className="welcome-actions">
          <button className="btn big" onClick={() => void open(window.sandox.vault.open)}><FolderOpen size={16} /> Open a folder</button>
          <button className="btn big ghost" onClick={() => void open(window.sandox.vault.create)}><Plus size={16} /> New vault</button>
        </div>
        {settings !== null && settings.recentVaults.length > 0 && (
          <div className="recent">
            <div className="recent-title">Recent</div>
            {settings.recentVaults.map((v) => (
              <button key={v} className="recent-item" onClick={() => void open(() => window.sandox.vault.load(v))}>
                <span>{v.split(/[\\/]/).pop()}</span>
                <span className="recent-path">{v}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

const VIEW_META: Record<string, { label: string; icon: React.JSX.Element }> = {
  [GRAPH_TAB]: { label: 'Graph', icon: <Waypoints size={14} className="file-icon" /> },
  [LIBRARY_TAB]: { label: 'Library', icon: <LibraryBig size={14} className="file-icon" /> },
  [MAP_TAB]: { label: 'Map', icon: <Orbit size={14} className="file-icon" /> }
}

const Tab = ({ path, index }: { path: string; index: number }): React.JSX.Element => {
  const active = useStore((s) => s.active === path)
  const dirty = useStore((s) => {
    const d = s.docs[path]
    return d !== undefined && d.content !== d.saved
  })
  const [over, setOver] = useState(false)
  const kind = kindOf(path)
  const label =
    isViewTab(path) ? (VIEW_META[path]?.label ?? path)
    : kind === 'markdown' ? stem(path) : baseName(path)
  return (
    <div
      className={`tab ${active ? 'active' : ''} ${over ? 'drop-over' : ''}`}
      title={isViewTab(path) ? label : path}
      draggable
      onClick={() => setActive(path)}
      onAuxClick={(e) => e.button === 1 && closeTab(path)}
      onContextMenu={(e) => {
        e.preventDefault()
        openMenu(e.clientX, e.clientY, [
          { label: 'Close', hint: `${mod}W`, action: () => closeTab(path) },
          { label: 'Close others', action: () => useStore.getState().tabs.filter((other) => other !== path).forEach(closeTab) },
          ...(isViewTab(path) ? [] : [{ label: '', separator: true }, ...fileMenu(path).slice(1)])
        ])
      }}
      onDragStart={(e) => e.dataTransfer.setData('application/x-sandox-tab', String(index))}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('application/x-sandox-tab')) return
        e.preventDefault()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false)
        const from = Number(e.dataTransfer.getData('application/x-sandox-tab'))
        useStore.setState((s) => {
          const tabs = [...s.tabs]
          const [moved] = tabs.splice(from, 1)
          if (moved === undefined) return {}
          tabs.splice(index, 0, moved)
          return { tabs }
        })
      }}
    >
      {isViewTab(path) ? VIEW_META[path]?.icon : kind !== 'markdown' && <FileIcon path={path} size={14} />}
      <span className="tab-label">{label}</span>
      <button
        className={`tab-close ${dirty ? 'dirty' : ''}`}
        onClick={(e) => {
          e.stopPropagation()
          closeTab(path)
        }}
      >
        <X size={12} />
      </button>
    </div>
  )
}

const newMenu = (): MenuItem[] => [
  { label: 'New note', hint: `${mod}N`, action: () => void newNoteInActiveFolder() },
  { label: 'Quick capture', hint: `${mod}${isMac ? '⇧' : 'Shift '}N`, action: () => useStore.setState({ capture: true }) },
  { label: '', separator: true },
  { label: 'New folder', action: () => void createFolder() },
  { label: 'Add files…', action: () => void importInto('') }
]

const TopBar = (): React.JSX.Element => {
  const tabs = useStore((s) => s.tabs)
  const sidebar = useStore((s) => s.leftPanel !== null)
  const inspector = useStore((s) => s.inspector)
  return (
    <header className={`topbar ${isMac && !sidebar ? 'inset' : ''}`}>
      <button className="icon-btn no-drag" title={`Sidebar (${mod}\\)`} onClick={() => setUi({ leftPanel: sidebar ? null : 'files' })}><PanelLeft size={15} /></button>
      <div className="tabs">
        {tabs.map((tab, i) => <Tab key={tab} path={tab} index={i} />)}
        <button
          className="icon-btn no-drag tab-new"
          title="New"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect()
            openMenu(r.left, r.bottom + 6, newMenu())
          }}
        >
          <Plus size={15} />
        </button>
      </div>
      <button className="find-btn no-drag" title="Find anything" onClick={() => openPalette()}>
        <Search size={13} />
        <span>Find</span>
        <kbd>{mod}K</kbd>
      </button>
      <button className={`icon-btn no-drag ${inspector ? 'on' : ''}`} title={`Outline and links (${mod}I)`} onClick={() => setUi({ inspector: !inspector })}><PanelRight size={15} /></button>
    </header>
  )
}

const MODES: { id: MdMode; icon: React.JSX.Element; label: string }[] = [
  { id: 'edit', icon: <PenLine size={13} />, label: 'Write' },
  { id: 'split', icon: <Columns2 size={13} />, label: 'Split' },
  { id: 'preview', icon: <Eye size={13} />, label: 'Read' }
]

const formatJson = (path: string): void => {
  const doc = useStore.getState().docs[path]
  if (doc === undefined) return
  try {
    setContent(path, `${JSON.stringify(JSON.parse(doc.content), null, 2)}\n`)
  } catch (err) {
    reportError(err)
  }
}

type PaneId = 'main' | 'side'

const PaneHeader = ({ path, pane }: { path: string; pane: PaneId }): React.JSX.Element => {
  const mode = useStore((s) => s.mdMode)
  const split = useStore((s) => s.side !== null)
  const saved = useStore((s) => {
    const d = s.docs[path]
    return d === undefined || d.content === d.saved
  })
  const kind = kindOf(path)
  const crumbs = dirName(path).split('/').filter((c) => c !== '')
  const more = (e: MouseEvent): void => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    openMenu(r.right - 220, r.bottom + 6, [
      ...(pane === 'main' ? [{ label: 'Move to side pane', hint: `${mod}${isMac ? '⇧' : 'Shift '}\\`, action: moveToSide }] : [{ label: 'Open as tab', action: () => void openFile(path).then(closeSide) }]),
      ...(split ? [{ label: 'Swap panes', action: swapPanes }] : []),
      { label: '', separator: true },
      ...fileMenu(path).slice(3)
    ])
  }
  return (
    <div className="pane-header">
      <div className="crumbs">
        {crumbs.map((c, i) => <span key={i} className="crumb">{c}<span className="crumb-sep">/</span></span>)}
        <span className="crumb current">{kind === 'markdown' ? stem(path) : baseName(path)}</span>
        {!saved && <span className="unsaved" title="Saving…" />}
      </div>
      <div className="spacer" />
      {(kind === 'markdown' || kind === 'tex') && pane === 'main' && (
        <div className="segmented small" title={`Switch (${mod}E)`}>
          {MODES.map((m) => (
            <button key={m.id} className={mode === m.id ? 'on' : ''} onClick={() => setUi({ mdMode: m.id })} title={m.label}>{m.icon}</button>
          ))}
        </div>
      )}
      {(kind === 'markdown' || kind === 'tex') && pane === 'side' && (
        <button className="icon-btn" title="Write or read" onClick={cycleMode}>{mode === 'preview' ? <PenLine size={14} /> : <Eye size={14} />}</button>
      )}
      {kind === 'json' && <button className="icon-btn" title="Format JSON" onClick={() => formatJson(path)}><WandSparkles size={14} /></button>}
      {pane === 'side' && <button className="icon-btn" title="Swap panes" onClick={swapPanes}><ArrowLeftRight size={14} /></button>}
      <button className="icon-btn" title="More" onClick={more}><MoreHorizontal size={15} /></button>
      {pane === 'side' && <button className="icon-btn" title="Close side pane" onClick={closeSide}><X size={14} /></button>}
    </div>
  )
}

const Viewer = ({ path, pane }: { path: string; pane: PaneId }): React.JSX.Element => {
  const stored = useStore((s) => s.mdMode)
  if (path === GRAPH_TAB) return <ErrorBoundary label="The graph"><GraphView /></ErrorBoundary>
  if (path === LIBRARY_TAB) return <ErrorBoundary label="The library"><LibraryView /></ErrorBoundary>
  if (path === MAP_TAB) return <ErrorBoundary label="The map"><MapView /></ErrorBoundary>
  const kind = kindOf(path)
  const mode: MdMode = pane === 'side' && stored === 'split' ? 'edit' : stored
  const body =
    kind === 'markdown' ? <MarkdownView path={path} mode={mode} />
    : kind === 'tex' ? <TexView path={path} mode={mode} />
    : kind === 'json' || kind === 'yaml' || kind === 'code' || kind === 'text' ? <CodeView path={path} kind={kind} />
    : kind === 'csv' ? <CsvView path={path} />
    : kind === 'pdf' ? <PdfView path={path} />
    : kind === 'docx' ? <DocxView path={path} />
    : kind === 'image' ? <ImageView path={path} />
    : kind === 'video' ? <VideoView path={path} />
    : kind === 'audio' ? <AudioView path={path} />
    : <OtherView path={path} />
  return (
    <>
      <PaneHeader path={path} pane={pane} />
      <div className="pane-body" key={path}><ErrorBoundary label={baseName(path)}>{body}</ErrorBoundary></div>
    </>
  )
}

const greeting = (): string => {
  const h = new Date().getHours()
  return h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'
}

const Home = (): React.JSX.Element => {
  const recent = useStore((s) => s.recent)
  const files = useStore((s) => s.files)
  const shown = recent.filter((r) => files.includes(r)).slice(0, 6)
  return (
    <div className="home">
      <div className="home-inner">
        <p className="home-date">{new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</p>
        <h1>{greeting()}</h1>
        <button className="home-find" onClick={() => openPalette()}>
          <Search size={16} />
          <span>Find a file, text or command…</span>
          <kbd>{mod}K</kbd>
        </button>
        <div className="home-actions">
          <button onClick={() => void newNoteInActiveFolder()}><Plus size={15} /><span>New note</span><kbd>{mod}N</kbd></button>
          <button onClick={() => useStore.setState({ capture: true })}><NotebookPen size={15} /><span>Quick capture</span></button>
          <button onClick={openInbox}><Inbox size={15} /><span>Inbox</span></button>
          <button onClick={() => void openFile(LIBRARY_TAB)}><LibraryBig size={15} /><span>Library</span></button>
        </div>
        {shown.length > 0 && (
          <div className="home-recent">
            <div className="result-section">Jump back in</div>
            {shown.map((path) => (
              <button key={path} onClick={() => void openByUser(path)}>
                <FileIcon path={path} size={15} />
                <span>{kindOf(path) === 'markdown' ? stem(path) : baseName(path)}</span>
                <em>{dirName(path)}</em>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

const SPLIT_KEY = 'sandox.split'

const Panes = (): React.JSX.Element => {
  const active = useStore((s) => s.active)
  const side = useStore((s) => s.side)
  const host = useRef<HTMLDivElement>(null)
  const [ratio, setRatio] = useState(() => Number(localStorage.getItem(SPLIT_KEY) ?? '0.5') || 0.5)
  const [dragging, setDragging] = useState(false)
  return (
    <div className={`panes ${dragging ? 'dragging' : ''}`} ref={host}>
      <section className="pane" style={side === null ? undefined : { flex: `${ratio} 1 0` }}>
        {active === null ? <Home /> : <Viewer path={active} pane="main" />}
      </section>
      {side !== null && (
        <>
          <div
            className="pane-resizer"
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId)
              setDragging(true)
            }}
            onPointerMove={(e) => {
              const r = host.current?.getBoundingClientRect()
              if (!dragging || r === undefined) return
              setRatio(Math.min(0.8, Math.max(0.2, (e.clientX - r.left) / r.width)))
            }}
            onPointerUp={() => {
              setDragging(false)
              localStorage.setItem(SPLIT_KEY, String(ratio))
            }}
            onDoubleClick={() => setRatio(0.5)}
          />
          <section className="pane side" style={{ flex: `${1 - ratio} 1 0` }}>
            <Viewer path={side} pane="side" />
          </section>
        </>
      )}
    </div>
  )
}

const Workspace = (): React.JSX.Element => {
  const focus = useStore((s) => s.focus)
  return (
    <div className={`workspace ${focus ? 'focus' : ''}`}>
      <Sidebar />
      <main className="main">
        <TopBar />
        <Panes />
      </main>
      <Inspector />
      {focus && <button className="focus-exit" title={`Leave focus mode (${mod}.)`} onClick={() => setUi({ focus: false })}><X size={14} /></button>}
    </div>
  )
}

const useShortcuts = (): void => {
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        const s = useStore.getState()
        if (s.settingsOpen) useStore.setState({ settingsOpen: false })
        else if (s.focus && s.palette === null && !s.capture) setUi({ focus: false })
      }
      if (handleShortcut(e)) e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
}

const useTheme = (): void => {
  const theme = useStore((s) => s.settings?.theme ?? 'dark')
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = (): void => {
      const root = document.documentElement
      const resolved = resolveTheme(theme, media.matches)
      root.dataset.theme = resolved.base
      root.dataset.palette = resolved.id
      for (const [k, v] of Object.entries(resolved.palette)) root.style.setProperty(`--${k}`, v)
    }
    apply()
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [theme])
}

export const App = (): React.JSX.Element => {
  const ready = useStore((s) => s.settings !== null)
  const vault = useStore((s) => s.vault)
  useTheme()
  useShortcuts()
  useEffect(() => {
    document.documentElement.dataset.platform = window.sandox.platform
    void initApp().catch(reportError)
    const flush = (): void => void saveAll()
    window.addEventListener('blur', flush)
    const stopFlush = window.sandox.onFlush(saveAll)
    const stopWatch = window.sandox.vault.onChanged((paths) => void handleExternalChanges(paths).catch(reportError))
    return () => {
      window.removeEventListener('blur', flush)
      stopFlush()
      stopWatch()
    }
  }, [])
  useEffect(() => stopAudio, [vault?.root])
  return (
    <>
      <ErrorBoundary label="Sandox">{ready && (vault === null ? <Welcome /> : <Workspace />)}</ErrorBoundary>
      <Palette />
      <QuickCapture />
      <SettingsModal />
      <PromptDialog />
      <ConfirmDialog />
      <ContextMenu />
      <Toasts />
    </>
  )
}
