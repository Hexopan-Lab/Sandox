import { LayoutGrid, List, Plus, Search, Upload } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { baseName, dirName, extOf, kindOf, vaultUrl, type FileKind } from '../lib/files'
import { buildKnowledge, fileLabel, useAnalysis, useKnowledge } from '../lib/knowledge'
import { openByUser } from '../lib/links'
import { importInto, openMenu, useStore } from '../store'
import { ago, formatSize } from './Inspector'
import { fileMenu, FileIcon } from './Sidebar'

const GROUPS: { id: string; label: string; kinds: FileKind[] }[] = [
  { id: 'all', label: 'All', kinds: [] },
  { id: 'notes', label: 'Notes', kinds: ['markdown', 'text'] },
  { id: 'pdf', label: 'PDF', kinds: ['pdf'] },
  { id: 'video', label: 'Video', kinds: ['video'] },
  { id: 'audio', label: 'Audio', kinds: ['audio'] },
  { id: 'images', label: 'Images', kinds: ['image'] },
  { id: 'tex', label: 'LaTeX', kinds: ['tex'] },
  { id: 'docs', label: 'Word', kinds: ['docx'] },
  { id: 'data', label: 'Data', kinds: ['json', 'yaml', 'csv'] },
  { id: 'code', label: 'Code', kinds: ['code'] },
  { id: 'other', label: 'Other', kinds: ['other'] }
]

type Sort = 'modified' | 'name' | 'size' | 'type'

const Card = ({ path, keywords, list }: { path: string; keywords: string[]; list: boolean }): React.JSX.Element => {
  const meta = useStore((s) => s.meta[path])
  const kind = kindOf(path)
  return (
    <div
      className={`lib-card kind-${kind} ${list ? 'row' : ''}`}
      onClick={(e) => void openByUser(path, { side: e.metaKey || e.ctrlKey })}
      onContextMenu={(e) => {
        e.preventDefault()
        openMenu(e.clientX, e.clientY, fileMenu(path))
      }}
    >
      {!list && kind === 'image' && <img className="lib-thumb" src={vaultUrl(path)} alt="" loading="lazy" />}
      {!list && kind === 'video' && <video className="lib-thumb" src={`${vaultUrl(path)}#t=2`} preload="metadata" muted />}
      <div className="lib-card-head">
        <span className={`lib-icon kind-${kind}`}><FileIcon path={path} size={list ? 15 : 17} /></span>
        <div className="lib-name">
          <strong title={path}>{fileLabel(path)}</strong>
          <span className="muted small">
            {dirName(path) === '' ? 'Vault' : dirName(path)}{meta === undefined ? '' : ` · ${ago(meta.mtime)} · ${formatSize(meta.size)}`}
          </span>
        </div>
        <span className="lib-ext">{baseName(path).includes('.') ? extOf(path) : ''}</span>
      </div>
      {keywords.length > 0 && (
        <div className="kw-row">
          {keywords.slice(0, list ? 4 : 6).map((k) => <span key={k} className="kw">{k}</span>)}
        </div>
      )}
    </div>
  )
}

export const LibraryView = (): React.JSX.Element => {
  const files = useStore((s) => s.files)
  const meta = useStore((s) => s.meta)
  const building = useKnowledge((s) => s.building)
  const analysis = useAnalysis()
  const [group, setGroup] = useState('all')
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<Sort>('modified')
  const [list, setList] = useState(false)
  const [limit, setLimit] = useState(120)
  const [over, setOver] = useState(false)

  useEffect(() => {
    const timer = window.setTimeout(() => void buildKnowledge(), 400)
    return () => window.clearTimeout(timer)
  }, [files, meta])

  const counts = useMemo(() => Object.fromEntries(GROUPS.map((g) => [g.id, g.kinds.length === 0 ? files.length : files.filter((f) => g.kinds.includes(kindOf(f))).length])), [files])
  const shown = useMemo(() => {
    const kinds = GROUPS.find((g) => g.id === group)?.kinds ?? []
    const q = query.trim().toLowerCase()
    return files
      .filter((f) => kinds.length === 0 || kinds.includes(kindOf(f)))
      .filter((f) => q === '' || f.toLowerCase().includes(q) || (analysis.keywords[f] ?? []).some((k) => k.includes(q)))
      .sort((a, b) =>
        sort === 'name' ? fileLabel(a).localeCompare(fileLabel(b)) : sort === 'size' ? (meta[b]?.size ?? 0) - (meta[a]?.size ?? 0) : sort === 'type' ? kindOf(a).localeCompare(kindOf(b)) || a.localeCompare(b) : (meta[b]?.mtime ?? 0) - (meta[a]?.mtime ?? 0)
      )
  }, [files, group, query, sort, meta, analysis])

  return (
    <div
      className={`library ${over ? 'drop-over' : ''}`}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        setOver(true)
      }}
      onDragLeave={(e) => e.currentTarget === e.target && setOver(false)}
      onDrop={(e) => {
        setOver(false)
        if (e.dataTransfer.files.length === 0) return
        e.preventDefault()
        void importInto('Inbox', [...e.dataTransfer.files].map((f) => window.sandox.vault.pathForFile(f)).filter((p) => p !== ''))
      }}
    >
      <header className="view-head">
        <div>
          <h2>Library</h2>
          <p className="muted small">{files.length.toLocaleString()} files{building ? ' · reading keywords…' : ''}</p>
        </div>
        <div className="spacer" />
        <div className="search-box inline">
          <Search size={14} />
          <input placeholder="Filter by name or keyword…" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <button className="btn small" onClick={() => void importInto('Inbox')}><Plus size={14} /> Add files</button>
      </header>
      <div className="lib-toolbar">
        <div className="chip-row">
          {GROUPS.filter((g) => g.id === 'all' || (counts[g.id] ?? 0) > 0).map((g) => (
            <button key={g.id} className={`chip ${group === g.id ? 'on' : ''}`} onClick={() => setGroup(g.id)}>
              {g.label} <span>{counts[g.id]}</span>
            </button>
          ))}
        </div>
        <div className="spacer" />
        <select className="select" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
          <option value="modified">Recently changed</option>
          <option value="name">Name</option>
          <option value="type">Type</option>
          <option value="size">Size</option>
        </select>
        <div className="segmented small">
          <button className={!list ? 'on' : ''} onClick={() => setList(false)} title="Cards"><LayoutGrid size={14} /></button>
          <button className={list ? 'on' : ''} onClick={() => setList(true)} title="List"><List size={14} /></button>
        </div>
      </div>
      <div className="lib-scroll">
        <div className={list ? 'lib-list' : 'lib-grid'}>
          {shown.slice(0, limit).map((f) => <Card key={f} path={f} keywords={analysis.keywords[f] ?? []} list={list} />)}
        </div>
        {shown.length > limit && <button className="btn ghost show-more" onClick={() => setLimit(limit + 200)}>Show {Math.min(200, shown.length - limit)} more</button>}
        {shown.length === 0 && <div className="empty-pane">Nothing matches. Drop files anywhere here to add them.</div>}
      </div>
      {over && <div className="drop-hint"><Upload size={28} /><span>Drop to add to <strong>Inbox/</strong></span></div>}
    </div>
  )
}
