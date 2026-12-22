import {
  BookOpen,
  Braces,
  Check,
  ChevronRight,
  ChevronsDownUp,
  File,
  FileCode,
  FilePlus,
  FileText,
  FileType,
  Film,
  Files,
  FolderPlus,
  Hash,
  Image,
  LibraryBig,
  ListChecks,
  ListTree,
  Music,
  Orbit,
  Plus,
  Search,
  Settings,
  Sigma,
  Sparkles,
  Table2,
  Waypoints,
  X,
  type LucideIcon
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type DragEvent, type MouseEvent } from 'react'
import type { SearchHit, TreeNode } from '@shared/types'
import { isMac } from '../lib/commands'
import { baseName, dirName, GRAPH_TAB, isTextKind, joinPath, kindOf, LIBRARY_TAB, linkNameFor, MAP_TAB, stem, type FileKind } from '../lib/files'
import { openByUser, openHit } from '../lib/links'
import {
  closeVault,
  createFolder,
  createNote,
  deletePath,
  importInto,
  openFile,
  openMenu,
  promptRename,
  renamePath,
  reportError,
  setUi,
  toggleTaskLine,
  useStore,
  type LeftPanel,
  type MenuItem
} from '../store'
import { NowPlaying } from './Media'

const KIND_ICON: Record<FileKind, { icon: LucideIcon; tone: string }> = {
  markdown: { icon: FileText, tone: 'tone-muted' },
  json: { icon: Braces, tone: 'tone-amber' },
  yaml: { icon: ListTree, tone: 'tone-teal' },
  csv: { icon: Table2, tone: 'tone-green' },
  code: { icon: FileCode, tone: 'tone-blue' },
  text: { icon: FileText, tone: 'tone-muted' },
  tex: { icon: Sigma, tone: 'tone-teal' },
  pdf: { icon: BookOpen, tone: 'tone-red' },
  docx: { icon: FileType, tone: 'tone-blue' },
  image: { icon: Image, tone: 'tone-pink' },
  video: { icon: Film, tone: 'tone-accent' },
  audio: { icon: Music, tone: 'tone-green' },
  other: { icon: File, tone: 'tone-muted' }
}

export const FileIcon = ({ path, size = 15 }: { path: string; size?: number }): React.JSX.Element => {
  const { icon: Icon, tone } = KIND_ICON[kindOf(path)]
  return <Icon size={size} className={`file-icon ${tone}`} strokeWidth={1.7} />
}

const DRAG_TYPE = 'application/x-sandox-path'

const dropInto = async (e: DragEvent, dir: string): Promise<void> => {
  e.preventDefault()
  e.stopPropagation()
  if (!e.dataTransfer.types.includes(DRAG_TYPE) && e.dataTransfer.files.length > 0) {
    await importInto(dir, [...e.dataTransfer.files].map((f) => window.sandox.vault.pathForFile(f)).filter((p) => p !== ''))
    return
  }
  const from = e.dataTransfer.getData(DRAG_TYPE)
  if (from === '' || from === dir || dir.startsWith(`${from}/`) || dirName(from) === dir) return
  await renamePath(from, joinPath(dir, baseName(from)))
}

export const fileMenu = (path: string, isDir = false): MenuItem[] => [
  ...(isDir
    ? [
        { label: 'New note', action: () => void createNote(path) },
        { label: 'New folder', action: () => void createFolder(path) },
        { label: 'Add files here…', action: () => void importInto(path) },
        { label: '', separator: true }
      ]
    : [
        { label: 'Open', action: () => void openByUser(path) },
        { label: 'Open beside', hint: `${isMac ? '⌘' : 'Ctrl'} click`, action: () => void openByUser(path, { side: true }) },
        { label: '', separator: true }
      ]),
  { label: 'Rename…', action: () => void promptRename(path) },
  ...(isDir
    ? []
    : [
        { label: 'Copy link', action: () => void navigator.clipboard.writeText(`[[${linkNameFor(path, useStore.getState().files)}]]`) },
        ...(isTextKind(kindOf(path)) ? [{ label: 'Version history…', action: () => useStore.setState({ versionsOf: path }) }] : [])
      ]),
  { label: 'Copy path', action: () => void navigator.clipboard.writeText(path) },
  { label: 'Reveal in folder', action: () => void window.sandox.vault.reveal(path) },
  ...(isDir ? [] : [{ label: 'Open in default app', action: () => void window.sandox.vault.openExternal(path).catch(reportError) }]),
  { label: '', separator: true },
  { label: 'Move to Trash', danger: true, action: () => void deletePath(path, isDir) }
]

const TreeRow = ({ node, depth }: { node: TreeNode; depth: number }): React.JSX.Element => {
  const active = useStore((s) => s.active === node.path || s.side === node.path)
  const open = useStore((s) => s.expanded[node.path] === true)
  const dirty = useStore((s) => {
    const d = s.docs[node.path]
    return d !== undefined && d.content !== d.saved
  })
  const [over, setOver] = useState(false)
  const isDir = node.type === 'dir'
  const note = !isDir && kindOf(node.path) === 'markdown'

  const onClick = (e: MouseEvent): void => {
    if (isDir) setUi({ expanded: { ...useStore.getState().expanded, [node.path]: !open } })
    else void openByUser(node.path, { side: e.metaKey || e.ctrlKey })
  }

  return (
    <>
      <div
        className={`tree-row ${active ? 'active' : ''} ${over ? 'drop-over' : ''} ${isDir ? 'dir' : ''}`}
        style={{ paddingLeft: 8 + depth * 14 }}
        onClick={onClick}
        onContextMenu={(e) => {
          e.preventDefault()
          openMenu(e.clientX, e.clientY, fileMenu(node.path, isDir))
        }}
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setData(DRAG_TYPE, node.path)
          e.dataTransfer.effectAllowed = 'copyMove'
        }}
        onDragOver={(e) => {
          if (!isDir) return
          e.preventDefault()
          setOver(true)
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          setOver(false)
          if (isDir) void dropInto(e, node.path)
        }}
        title={node.path}
      >
        {isDir ? <ChevronRight size={13} className={`chevron ${open ? 'open' : ''}`} /> : note ? <span className="chevron-space" /> : <FileIcon path={node.path} size={14} />}
        <span className="tree-name">{isDir || !note ? node.name : stem(node.name)}</span>
        {dirty && <span className="dirty-dot" />}
      </div>
      {isDir && open && node.children?.map((c) => <TreeRow key={c.path} node={c} depth={depth + 1} />)}
    </>
  )
}

const FilesPanel = (): React.JSX.Element => {
  const tree = useStore((s) => s.tree)
  const vault = useStore((s) => s.vault)
  const [rootOver, setRootOver] = useState(false)
  return (
    <div className="panel">
      <div className="panel-header">
        <button
          className="vault-name"
          title={vault?.root}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect()
            openMenu(r.left, r.bottom + 4, [
              { label: 'Switch vault…', action: () => void closeVault() },
              { label: 'Reveal vault in folder', action: () => void window.sandox.vault.reveal('.') },
              { label: 'Settings', hint: isMac ? '⌘,' : 'Ctrl ,', action: () => useStore.setState({ settingsOpen: true }) }
            ])
          }}
        >
          {vault?.name}
        </button>
        <div className="panel-actions">
          <button className="icon-btn tiny" title="New note" onClick={() => void createNote()}><FilePlus size={14} /></button>
          <button className="icon-btn tiny" title="New folder" onClick={() => void createFolder()}><FolderPlus size={14} /></button>
          <button className="icon-btn tiny" title="Add files" onClick={() => void importInto('')}><Plus size={14} /></button>
          <button className="icon-btn tiny" title="Collapse all" onClick={() => setUi({ expanded: {} })}><ChevronsDownUp size={14} /></button>
        </div>
      </div>
      <div
        className={`tree ${rootOver ? 'drop-over' : ''}`}
        onDragOver={(e) => {
          e.preventDefault()
          setRootOver(true)
        }}
        onDragLeave={() => setRootOver(false)}
        onDrop={(e) => {
          setRootOver(false)
          void dropInto(e, '')
        }}
        onContextMenu={(e) => {
          if (e.target !== e.currentTarget) return
          e.preventDefault()
          openMenu(e.clientX, e.clientY, [
            { label: 'New note', action: () => void createNote() },
            { label: 'New folder', action: () => void createFolder() },
            { label: 'Add files…', action: () => void importInto('') }
          ])
        }}
      >
        {tree.map((n) => <TreeRow key={n.path} node={n} depth={0} />)}
        {tree.length === 0 && (
          <div className="tree-empty">
            <p>Nothing here yet.</p>
            <p className="muted small">Start a note, or drop in PDFs, videos, music and anything else.</p>
            <button className="btn small" onClick={() => void createNote()}><FilePlus size={14} /> New note</button>
          </div>
        )}
      </div>
    </div>
  )
}

// Marks every word of the query, leaving out filters such as type:pdf and words that were excluded.
export const Highlight = ({ text, query }: { text: string; query: string }): React.JSX.Element => {
  const words = [...query.matchAll(/(-?)(?:(tag|path|file|type|kind):)?(?:"([^"]+)"|(\S+))/gi)]
    .filter((m) => m[1] !== '-' && m[2] === undefined)
    .map((m) => (m[3] ?? m[4] ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  if (words.length === 0) return <>{text}</>
  return <>{text.split(new RegExp(`(${words.join('|')})`, 'gi')).map((part, i) => (i % 2 === 1 ? <mark key={i}>{part}</mark> : part))}</>
}

const SearchPanel = (): React.JSX.Element => {
  const query = useStore((s) => s.searchQuery)
  const files = useStore((s) => s.files)
  const index = useStore((s) => s.index)
  const [hits, setHits] = useState<SearchHit[]>([])
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const q = query.trim()

  useEffect(() => {
    input.current?.focus()
    input.current?.select()
  }, [])

  useEffect(() => {
    if (q === '') {
      setHits([])
      return
    }
    let alive = true
    setBusy(true)
    const timer = window.setTimeout(() => {
      window.sandox.vault.search(q).then(
        (found) => {
          if (!alive) return
          setHits(found)
          setBusy(false)
        },
        (err: unknown) => {
          reportError(err)
          setBusy(false)
        }
      )
    }, 200)
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [q])

  const tags = useMemo(() => {
    const counts = new Map<string, number>()
    for (const e of index) for (const tag of e.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1)
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  }, [index])
  const names = useMemo(() => (q === '' ? [] : files.filter((f) => baseName(f).toLowerCase().includes(q.toLowerCase())).slice(0, 20)), [files, q])
  const grouped = useMemo(() => {
    const map = new Map<string, SearchHit[]>()
    for (const h of hits) map.set(h.path, [...(map.get(h.path) ?? []), h])
    return [...map.entries()]
  }, [hits])

  return (
    <div className="panel">
      <div className="search-box">
        <Search size={14} />
        <input ref={input} placeholder="Search in all files…" value={query} onChange={(e) => setUi({ searchQuery: e.target.value })} />
        {query !== '' && <button className="icon-btn tiny" title="Clear" onClick={() => setUi({ searchQuery: '' })}><X size={12} /></button>}
      </div>
      <div className="search-results">
        {q === '' && tags.length > 0 && (
          <>
            <div className="result-section">Tags</div>
            <div className="tag-cloud">
              {tags.map(([tag, count]) => (
                <button key={tag} className="chip" onClick={() => setUi({ searchQuery: `#${tag}` })}><Hash size={11} />{tag}<span>{count}</span></button>
              ))}
            </div>
          </>
        )}
        {q === '' && <div className="search-help muted small">Finds files that contain every word, in notes, PDFs, transcripts and code. Narrow it down with <kbd>"exact words"</kbd> <kbd>-without</kbd> <kbd>#tag</kbd> <kbd>type:pdf</kbd> <kbd>path:folder</kbd></div>}
        {names.length > 0 && <div className="result-section">Names</div>}
        {names.map((f) => (
          <div key={f} className="result-file" onClick={() => void openByUser(f)}>
            <FileIcon path={f} />
            <span><Highlight text={baseName(f)} query={q} /></span>
          </div>
        ))}
        {grouped.length > 0 && <div className="result-section">Text · {hits.length}{hits.length >= 200 ? '+' : ''}</div>}
        {grouped.map(([path, list]) => (
          <div key={path} className="result-group">
            <div className="result-file" onClick={() => void openFile(path)}>
              <FileIcon path={path} />
              <span>{kindOf(path) === 'markdown' ? stem(path) : baseName(path)}</span>
              <span className="count">{list.length}</span>
            </div>
            {list.slice(0, 6).map((h) => (
              <div key={`${h.page ?? 0}:${h.line}`} className="result-line" dir="auto" onClick={(e) => void openHit(h, e.metaKey || e.ctrlKey)}>
                {h.page !== undefined && <b>p. {h.page}</b>}
                <span><Highlight text={h.text} query={q} /></span>
              </div>
            ))}
          </div>
        ))}
        {!busy && q !== '' && hits.length === 0 && names.length === 0 && <div className="muted pad small">No results</div>}
      </div>
    </div>
  )
}

export const plainTask = (text: string): string =>
  text
    .replace(/!?\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
    .replace(/!?\[\[([^\]]+)\]\]/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/==([^=]+)==/g, '$1')
    .replace(/(\*\*|__|~~|`)/g, '')

const TasksPanel = (): React.JSX.Element => {
  const index = useStore((s) => s.index)
  const [show, setShow] = useState<'open' | 'done'>('open')
  const groups = useMemo(
    () =>
      index
        .map((e) => ({ path: e.path, tasks: e.tasks.filter((task) => task.done === (show === 'done')) }))
        .filter((g) => g.tasks.length > 0)
        .sort((a, b) => a.path.localeCompare(b.path)),
    [index, show]
  )
  const total = groups.reduce((a, g) => a + g.tasks.length, 0)
  return (
    <div className="panel">
      <div className="panel-header">
        <span className="panel-title">{total} {show === 'open' ? 'to do' : 'done'}</span>
        <div className="segmented small">
          <button className={show === 'open' ? 'on' : ''} onClick={() => setShow('open')}>Open</button>
          <button className={show === 'done' ? 'on' : ''} onClick={() => setShow('done')}>Done</button>
        </div>
      </div>
      <div className="task-panel">
        {groups.map((g) => (
          <div key={g.path} className="task-group">
            <div className="result-file" onClick={() => void openFile(g.path)}>
              <span>{stem(g.path)}</span>
              <span className="count">{g.tasks.length}</span>
            </div>
            {g.tasks.map((task) => (
              <div key={task.line} className={`task-row ${task.done ? 'done' : ''}`}>
                <button className={`round-check ${task.done ? 'on' : ''}`} onClick={() => void toggleTaskLine(g.path, task.line, task.text)}>
                  {task.done && <Check size={10} strokeWidth={3} />}
                </button>
                <span dir="auto" onClick={() => void openHit({ path: g.path, line: task.line + 1, text: '' })}>{plainTask(task.text)}</span>
              </div>
            ))}
          </div>
        ))}
        {total === 0 && <div className="muted pad small">{show === 'open' ? 'Nothing to do. Write “- [ ] something” in any note and it shows up here.' : 'No completed tasks yet.'}</div>}
      </div>
    </div>
  )
}

const MODES: { id: LeftPanel; icon: LucideIcon; title: string }[] = [
  { id: 'files', icon: Files, title: 'Files' },
  { id: 'search', icon: Search, title: `Search (${isMac ? '⌘⇧F' : 'Ctrl Shift F'})` },
  { id: 'tasks', icon: ListChecks, title: 'Tasks' }
]

const VIEWS: { tab: string; icon: LucideIcon; title: string }[] = [
  { tab: LIBRARY_TAB, icon: LibraryBig, title: 'Library' },
  { tab: GRAPH_TAB, icon: Waypoints, title: 'Link graph' },
  { tab: MAP_TAB, icon: Orbit, title: 'Knowledge map' }
]

const WIDTH = 'sandox.sidebar'

export const Sidebar = (): React.JSX.Element | null => {
  const panel = useStore((s) => s.leftPanel)
  const active = useStore((s) => s.active)
  const [width, setWidth] = useState(() => Math.min(480, Math.max(190, Number(localStorage.getItem(WIDTH) ?? '252') || 252)))
  if (panel === null) return null
  return (
    <aside className="sidebar" style={{ width }}>
      <div
        className="side-resizer"
        onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
        onPointerMove={(e) => e.buttons === 1 && setWidth(Math.min(480, Math.max(190, e.clientX)))}
        onPointerUp={() => localStorage.setItem(WIDTH, String(width))}
        onDoubleClick={() => setWidth(252)}
      />
      <div className="side-head">
        <div className="side-modes">
          {MODES.map(({ id, icon: Icon, title }) => (
            <button key={id} className={`icon-btn ${panel === id ? 'on' : ''}`} title={title} onClick={() => setUi({ leftPanel: id })}><Icon size={15} /></button>
          ))}
        </div>
      </div>
      {panel === 'files' && <FilesPanel />}
      {panel === 'search' && <SearchPanel />}
      {panel === 'tasks' && <TasksPanel />}
      <NowPlaying />
      <div className="side-foot">
        <button className="today-btn ask-btn" title={`Ask your vault (${isMac ? '⌘J' : 'Ctrl J'})`} onClick={() => setUi({ ask: true })}><Sparkles size={13} /> Ask</button>
        <button className="today-btn" title={`Quick capture to Inbox (${isMac ? '⌘⇧N' : 'Ctrl Shift N'})`} onClick={() => useStore.setState({ capture: true })}>Capture</button>
        <div className="spacer" />
        {VIEWS.map(({ tab, icon: Icon, title }) => (
          <button key={tab} className={`icon-btn ${active === tab ? 'on' : ''}`} title={title} onClick={() => void openFile(tab)}><Icon size={15} /></button>
        ))}
        <button className="icon-btn" title="Settings" onClick={() => useStore.setState({ settingsOpen: true })}><Settings size={15} /></button>
      </div>
    </aside>
  )
}
