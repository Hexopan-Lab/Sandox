import { forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY, type SimulationLinkDatum, type SimulationNodeDatum } from 'd3-force'
import { ArrowUpRight, Braces, Hash, Loader2, Network, Orbit, RefreshCw, Tags, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { kindOf, type FileKind } from '../lib/files'
import { buildKnowledge, fileLabel, propLabel, useAnalysis, useKnowledge, type Analysis } from '../lib/knowledge'
import { openFile, useStore } from '../store'
import { FileIcon } from './Sidebar'

type Mode = 'topics' | 'similar' | 'keys'

interface MNode extends SimulationNodeDatum {
  id: string
  label: string
  hub: boolean
  r: number
  color: number
  group: number
}

interface MLink extends SimulationLinkDatum<MNode> {
  w: number
}

interface MapData {
  nodes: MNode[]
  links: MLink[]
  groups: string[][]
  hidden: number
}

const PALETTE = 10
const cssVar = (name: string): string => getComputedStyle(document.documentElement).getPropertyValue(name).trim()

const build = (mode: Mode, a: Analysis, kinds: Set<FileKind>): MapData => {
  const allowed = (p: string): boolean => kinds.size === 0 || kinds.has(kindOf(p))
  const nodes = new Map<string, MNode>()
  const links: MLink[] = []
  const fileNode = (p: string, color: number, group = -1): MNode => {
    const existing = nodes.get(p)
    if (existing !== undefined) return existing
    const n: MNode = { id: p, label: fileLabel(p), hub: false, r: 4.5, color, group }
    nodes.set(p, n)
    return n
  }
  if (mode === 'topics') {
    const hubs = a.hubs.slice(0, 40)
    hubs.forEach((h, i) => {
      const files = h.files.filter(allowed)
      if (files.length < 2) return
      nodes.set(`kw:${h.term}`, { id: `kw:${h.term}`, label: h.term, hub: true, r: 7 + Math.sqrt(files.length) * 3.2, color: i % PALETTE, group: -1 })
    })
    for (const p of a.paths.filter(allowed)) {
      const mine = (a.keywords[p] ?? []).filter((k) => nodes.has(`kw:${k}`)).slice(0, 3)
      if (mine.length === 0) continue
      const hub = nodes.get(`kw:${mine[0]}`) as MNode
      fileNode(p, hub.color)
      mine.forEach((k, i) => links.push({ source: p, target: `kw:${k}`, w: i === 0 ? 1 : 0.4 }))
    }
    return { nodes: [...nodes.values()], links, groups: [], hidden: a.paths.filter(allowed).length - [...nodes.values()].filter((n) => !n.hub).length }
  }
  if (mode === 'similar') {
    const seen = new Set<string>()
    for (const p of Object.keys(a.neighbours).filter(allowed)) {
      const c = a.clusters[p] ?? 0
      fileNode(p, c < PALETTE ? c : -1, c)
      for (const nb of (a.neighbours[p] ?? []).slice(0, 3)) {
        if (!allowed(nb.path)) continue
        const key = [p, nb.path].sort().join('\u0000')
        if (seen.has(key)) continue
        seen.add(key)
        const c2 = a.clusters[nb.path] ?? 0
        fileNode(nb.path, c2 < PALETTE ? c2 : -1, c2)
        links.push({ source: p, target: nb.path, w: nb.score })
      }
    }
    for (const n of nodes.values()) n.r = 4 + Math.min(6, links.filter((l) => l.source === n.id || l.target === n.id).length)
    return { nodes: [...nodes.values()], links, groups: a.clusterLabels, hidden: 0 }
  }
  const props = a.props.filter((p) => !p.prop.startsWith('type:')).slice(0, 45)
  props.forEach((p, i) => {
    const files = p.files.filter(allowed)
    if (files.length === 0) return
    const color = p.prop.startsWith('#') ? 0 : p.prop.startsWith('key:') ? 1 : 2 + (i % (PALETTE - 2))
    nodes.set(`pr:${p.prop}`, { id: `pr:${p.prop}`, label: propLabel(p.prop), hub: true, r: 7 + Math.sqrt(files.length) * 3, color, group: -1 })
    for (const f of files) {
      fileNode(f, color)
      links.push({ source: f, target: `pr:${p.prop}`, w: 0.6 })
    }
  })
  return { nodes: [...nodes.values()], links, groups: [], hidden: 0 }
}

const ForceCanvas = ({ data, selected, onSelect, mode }: { data: MapData; selected: string | null; onSelect: (id: string | null) => void; mode: Mode }): React.JSX.Element => {
  const canvas = useRef<HTMLCanvasElement>(null)
  const selectedRef = useRef(selected)
  const redraw = useRef<() => void>(() => undefined)
  selectedRef.current = selected

  useEffect(() => redraw.current(), [selected])

  useEffect(() => {
    const c = canvas.current
    const ctx = c?.getContext('2d') ?? null
    if (c === null || ctx === null) return
    const nodes = data.nodes.map((n) => ({ ...n }))
    const links: MLink[] = data.links.map((l) => ({ ...l }))
    const view = { x: 0, y: 0, k: 1 }
    let hover: MNode | null = null
    let fitted = false
    let drag: { node: MNode | null; sx: number; sy: number; vx: number; vy: number; moved: boolean } | null = null
    const colors = Array.from({ length: PALETTE }, (_v, i) => cssVar(`--map-${i + 1}`))
    const muted = cssVar('--faint')
    const link = cssVar('--graph-link')
    const text = cssVar('--muted')
    const strong = cssVar('--text-strong')
    const bg = cssVar('--bg')
    const colorOf = (n: MNode): string => (n.color < 0 ? muted : (colors[n.color] ?? muted))

    const adjacency = new Map<string, Set<string>>()
    for (const l of data.links) {
      const s = l.source as string
      const t = l.target as string
      if (!adjacency.has(s)) adjacency.set(s, new Set())
      if (!adjacency.has(t)) adjacency.set(t, new Set())
      adjacency.get(s)?.add(t)
      adjacency.get(t)?.add(s)
    }

    const draw = (): void => {
      const r = c.getBoundingClientRect()
      ctx.save()
      ctx.clearRect(0, 0, r.width, r.height)
      ctx.translate(r.width / 2 + view.x, r.height / 2 + view.y)
      ctx.scale(view.k, view.k)
      const focus = hover ?? nodes.find((n) => n.id === selectedRef.current) ?? null
      const near = focus === null ? new Set<string>() : (adjacency.get(focus.id) ?? new Set<string>())
      const lit = (id: string): boolean => focus === null || focus.id === id || near.has(id)

      if (mode === 'similar' && data.groups.length > 0) {
        const centers = new Map<number, { x: number; y: number; n: number }>()
        for (const n of nodes) {
          if (n.group < 0 || n.group >= PALETTE) continue
          const cc = centers.get(n.group) ?? { x: 0, y: 0, n: 0 }
          centers.set(n.group, { x: cc.x + (n.x ?? 0), y: cc.y + (n.y ?? 0), n: cc.n + 1 })
        }
        for (const [g, cc] of centers) {
          if (cc.n < 2) continue
          const cx = cc.x / cc.n
          const cy = cc.y / cc.n
          let rad = 0
          for (const n of nodes) if (n.group === g) rad = Math.max(rad, Math.hypot((n.x ?? 0) - cx, (n.y ?? 0) - cy))
          ctx.globalAlpha = focus === null ? 0.1 : 0.05
          ctx.fillStyle = colors[g] ?? muted
          ctx.beginPath()
          ctx.arc(cx, cy, rad + 26, 0, Math.PI * 2)
          ctx.fill()
          ctx.globalAlpha = focus === null ? 0.95 : 0.5
          ctx.fillStyle = colors[g] ?? muted
          ctx.font = `700 ${13 / Math.max(view.k, 0.7)}px ui-sans-serif, -apple-system, system-ui`
          ctx.textAlign = 'center'
          ctx.fillText((data.groups[g] ?? []).slice(0, 2).join(' · ').toUpperCase(), cx, cy - rad - 32 / Math.max(view.k, 0.7))
        }
      }

      for (const l of links) {
        const s = l.source as MNode
        const t = l.target as MNode
        const on = focus !== null && (s.id === focus.id || t.id === focus.id)
        ctx.globalAlpha = focus === null ? 0.5 + l.w * 0.5 : on ? 0.95 : 0.12
        ctx.strokeStyle = on ? colorOf(s.hub ? s : t) : link
        ctx.lineWidth = (on ? 1.6 : 0.6 + l.w) / view.k
        ctx.beginPath()
        ctx.moveTo(s.x ?? 0, s.y ?? 0)
        ctx.lineTo(t.x ?? 0, t.y ?? 0)
        ctx.stroke()
      }
      for (const n of nodes) {
        ctx.globalAlpha = lit(n.id) ? 1 : 0.18
        const col = colorOf(n)
        if (n.hub) {
          ctx.fillStyle = col
          ctx.globalAlpha *= 0.22
          ctx.beginPath()
          ctx.arc(n.x ?? 0, n.y ?? 0, n.r + 5, 0, Math.PI * 2)
          ctx.fill()
          ctx.globalAlpha = lit(n.id) ? 1 : 0.18
        }
        ctx.fillStyle = col
        ctx.beginPath()
        ctx.arc(n.x ?? 0, n.y ?? 0, n.r, 0, Math.PI * 2)
        ctx.fill()
        if (n.id === selectedRef.current) {
          ctx.strokeStyle = strong
          ctx.lineWidth = 2 / view.k
          ctx.beginPath()
          ctx.arc(n.x ?? 0, n.y ?? 0, n.r + 3.5 / view.k, 0, Math.PI * 2)
          ctx.stroke()
        }
        const showLabel = n.hub || view.k > 1.15 || (focus !== null && lit(n.id)) || nodes.length < 40
        if (!showLabel) continue
        const size = n.hub ? 12.5 + Math.min(5, n.r / 6) : 11
        ctx.font = `${n.hub ? 650 : 500} ${size / Math.max(view.k, 0.75)}px ui-sans-serif, -apple-system, system-ui`
        ctx.textAlign = 'center'
        const y = n.hub ? (n.y ?? 0) + 4 / Math.max(view.k, 0.75) : (n.y ?? 0) + n.r + 13 / Math.max(view.k, 0.75)
        if (n.hub) {
          ctx.lineWidth = 4 / Math.max(view.k, 0.75)
          ctx.strokeStyle = bg
          ctx.strokeText(n.label, n.x ?? 0, y + n.r + 10 / Math.max(view.k, 0.75))
          ctx.fillStyle = strong
          ctx.fillText(n.label, n.x ?? 0, y + n.r + 10 / Math.max(view.k, 0.75))
        } else {
          ctx.fillStyle = hover?.id === n.id ? strong : text
          ctx.fillText(n.label.length > 28 ? `${n.label.slice(0, 27)}…` : n.label, n.x ?? 0, y)
        }
      }
      ctx.restore()
    }
    redraw.current = draw

    const fit = (): void => {
      if (nodes.length === 0) return
      const r = c.getBoundingClientRect()
      const xs = nodes.map((n) => n.x ?? 0)
      const ys = nodes.map((n) => n.y ?? 0)
      const w = Math.max(...xs) - Math.min(...xs) + 180
      const h = Math.max(...ys) - Math.min(...ys) + 260
      view.k = Math.min(2, Math.max(0.25, Math.min(r.width / w, r.height / h)))
      view.x = -((Math.max(...xs) + Math.min(...xs)) / 2) * view.k
      view.y = -((Math.max(...ys) + Math.min(...ys)) / 2) * view.k + 24
    }

    const groupCount = Math.min(PALETTE, Math.max(1, ...nodes.map((n) => n.group + 1)))
    const ring = mode === 'similar' && groupCount > 1 ? 120 + groupCount * 45 : 0
    const anchor = (n: MNode): { x: number; y: number } => {
      if (ring === 0 || n.group < 0 || n.group >= PALETTE) return { x: 0, y: 0 }
      const a = (n.group / groupCount) * Math.PI * 2 - Math.PI / 2
      return { x: Math.cos(a) * ring, y: Math.sin(a) * ring }
    }
    const sim = forceSimulation<MNode>(nodes)
      .force('link', forceLink<MNode, MLink>(links).id((d) => d.id).distance((l) => (mode === 'similar' ? 70 - l.w * 40 : 55 + (1 - l.w) * 40)).strength((l) => (mode === 'similar' ? 0.15 + l.w : 0.25 + l.w * 0.4)))
      .force('charge', forceManyBody<MNode>().strength((d) => (d.hub ? -420 : -70)))
      .force('x', forceX<MNode>((d) => anchor(d).x).strength(mode === 'similar' ? 0.12 : 0.04))
      .force('y', forceY<MNode>((d) => anchor(d).y).strength(mode === 'similar' ? 0.12 : 0.04))
      .force('collide', forceCollide<MNode>().radius((d) => d.r + (d.hub ? 18 : 5)))
      .on('tick', () => {
        if (!fitted && sim.alpha() < 0.25) {
          fitted = true
          fit()
        }
        draw()
      })

    const resize = (): void => {
      const r = c.getBoundingClientRect()
      const ratio = window.devicePixelRatio || 1
      c.width = r.width * ratio
      c.height = r.height * ratio
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
      draw()
    }
    const toWorld = (ev: { clientX: number; clientY: number }): { x: number; y: number } => {
      const r = c.getBoundingClientRect()
      return { x: (ev.clientX - r.left - r.width / 2 - view.x) / view.k, y: (ev.clientY - r.top - r.height / 2 - view.y) / view.k }
    }
    const pick = (ev: MouseEvent): MNode | null => {
      const p = toWorld(ev)
      let best: MNode | null = null
      let bestD = Infinity
      for (const n of nodes) {
        const d = Math.hypot((n.x ?? 0) - p.x, (n.y ?? 0) - p.y)
        if (d < n.r + 6 / view.k && d < bestD) {
          best = n
          bestD = d
        }
      }
      return best
    }
    const onDown = (ev: MouseEvent): void => {
      const node = pick(ev)
      fitted = true
      drag = { node, sx: ev.clientX, sy: ev.clientY, vx: view.x, vy: view.y, moved: false }
      if (node !== null) {
        node.fx = node.x
        node.fy = node.y
        sim.alphaTarget(0.2).restart()
      }
    }
    const onMove = (ev: MouseEvent): void => {
      if (drag === null) {
        if (ev.target !== c) return
        const h = pick(ev)
        if (h !== hover) {
          hover = h
          c.style.cursor = h === null ? 'grab' : 'pointer'
          draw()
        }
        return
      }
      if (Math.hypot(ev.clientX - drag.sx, ev.clientY - drag.sy) > 3) drag.moved = true
      if (drag.node !== null) {
        const p = toWorld(ev)
        drag.node.fx = p.x
        drag.node.fy = p.y
      } else {
        view.x = drag.vx + ev.clientX - drag.sx
        view.y = drag.vy + ev.clientY - drag.sy
        draw()
      }
    }
    const onUp = (): void => {
      if (drag === null) return
      if (drag.node !== null) {
        drag.node.fx = null
        drag.node.fy = null
        sim.alphaTarget(0)
      }
      if (!drag.moved) onSelect(drag.node?.id ?? null)
      drag = null
    }
    const onDbl = (ev: MouseEvent): void => {
      const n = pick(ev)
      if (n !== null && !n.hub) void openFile(n.id)
    }
    const onWheel = (ev: WheelEvent): void => {
      ev.preventDefault()
      fitted = true
      const r = c.getBoundingClientRect()
      const mx = ev.clientX - r.left - r.width / 2
      const my = ev.clientY - r.top - r.height / 2
      const k = Math.min(5, Math.max(0.15, view.k * Math.exp(-ev.deltaY * 0.0015)))
      view.x = mx - ((mx - view.x) * k) / view.k
      view.y = my - ((my - view.y) * k) / view.k
      view.k = k
      draw()
    }
    const ro = new ResizeObserver(resize)
    ro.observe(c)
    c.addEventListener('mousedown', onDown)
    c.addEventListener('dblclick', onDbl)
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    c.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      sim.stop()
      ro.disconnect()
      c.removeEventListener('mousedown', onDown)
      c.removeEventListener('dblclick', onDbl)
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      c.removeEventListener('wheel', onWheel)
    }
  }, [data, mode])

  return <canvas ref={canvas} />
}

const FileRow = ({ path, note }: { path: string; note?: string }): React.JSX.Element => (
  <button className="map-file" onClick={() => void openFile(path)}>
    <FileIcon path={path} size={14} />
    <span className="map-file-text">
      <span className="map-file-name">{fileLabel(path)}{note !== undefined && <em>{note}</em>}</span>
    </span>
  </button>
)

const Inspector = ({ id, analysis, onClose, onSelect }: { id: string; analysis: Analysis; onClose: () => void; onSelect: (id: string) => void }): React.JSX.Element => {
  if (id.startsWith('kw:') || id.startsWith('pr:')) {
    const isKw = id.startsWith('kw:')
    const key = id.slice(3)
    const files = isKw ? (analysis.hubs.find((h) => h.term === key)?.files ?? []) : (analysis.props.find((p) => p.prop === key)?.files ?? [])
    const related = isKw
      ? analysis.hubs.filter((h) => h.term !== key && h.files.some((f) => files.includes(f))).slice(0, 8).map((h) => h.term)
      : []
    return (
      <aside className="map-inspector">
        <div className="map-insp-head">
          <span className="map-hub-icon">{isKw ? <Hash size={15} /> : key.startsWith('#') ? <Tags size={15} /> : <Braces size={15} />}</span>
          <div>
            <h3>{isKw ? key : propLabel(key)}</h3>
            <span className="muted small">{files.length} files {isKw ? 'share this keyword' : 'have this property'}</span>
          </div>
          <button className="icon-btn" onClick={onClose}><X size={15} /></button>
        </div>
        {related.length > 0 && (
          <div className="kw-row pad-x">
            {related.map((t) => <button key={t} className="kw" onClick={() => onSelect(`kw:${t}`)}>{t}</button>)}
          </div>
        )}
        <div className="map-list">{files.map((f) => <FileRow key={f} path={f} />)}</div>
      </aside>
    )
  }
  const keywords = analysis.keywords[id] ?? []
  const similar = analysis.neighbours[id] ?? []
  return (
    <aside className="map-inspector">
      <div className="map-insp-head">
        <span className="map-hub-icon"><FileIcon path={id} size={16} /></span>
        <div>
          <h3>{fileLabel(id)}</h3>
          <span className="muted small">{id}</span>
        </div>
        <button className="icon-btn" onClick={onClose}><X size={15} /></button>
      </div>
      <div className="map-insp-actions">
        <button className="btn small" onClick={() => void openFile(id)}><ArrowUpRight size={13} /> Open</button>
      </div>
      {keywords.length > 0 && (
        <>
          <div className="result-section">Keywords</div>
          <div className="kw-row pad-x">
            {keywords.map((k) => <button key={k} className="kw" onClick={() => onSelect(`kw:${k}`)}>{k}</button>)}
          </div>
        </>
      )}
      {similar.length > 0 && (
        <>
          <div className="result-section">Most similar</div>
          <div className="map-list">{similar.map((s) => <FileRow key={s.path} path={s.path} note={`${Math.round(s.score * 100)}%`} />)}</div>
        </>
      )}
    </aside>
  )
}

const MODES: { id: Mode; label: string; icon: React.JSX.Element; hint: string }[] = [
  { id: 'topics', label: 'Topics', icon: <Orbit size={14} />, hint: 'Files grouped around the keywords they share' },
  { id: 'similar', label: 'Similar', icon: <Network size={14} />, hint: 'Files linked to their most similar files, coloured by cluster' },
  { id: 'keys', label: 'Keys', icon: <Braces size={14} />, hint: 'Files grouped by #tags, frontmatter properties and JSON/YAML/CSV keys' }
]

const KIND_FILTERS: { id: FileKind; label: string }[] = [
  { id: 'markdown', label: 'Notes' },
  { id: 'pdf', label: 'PDF' },
  { id: 'tex', label: 'LaTeX' },
  { id: 'docx', label: 'Word' },
  { id: 'json', label: 'JSON' },
  { id: 'yaml', label: 'YAML' },
  { id: 'csv', label: 'CSV' }
]

export const MapView = (): React.JSX.Element => {
  const files = useStore((s) => s.files)
  const meta = useStore((s) => s.meta)
  const knowledge = useKnowledge((s) => s.files)
  const building = useKnowledge((s) => s.building)
  const progress = useKnowledge((s) => s.progress)
  const [mode, setMode] = useState<Mode>('topics')
  const [kinds, setKinds] = useState<Set<FileKind>>(new Set())
  const [selected, setSelected] = useState<string | null>(null)

  useEffect(() => {
    const t = window.setTimeout(() => void buildKnowledge(), 300)
    return () => window.clearTimeout(t)
  }, [files, meta])

  const analysis = useAnalysis()
  const data = useMemo(() => build(mode, analysis, kinds), [mode, analysis, kinds])
  const presentKinds = useMemo(() => new Set(Object.keys(knowledge).map(kindOf)), [knowledge])

  return (
    <div className="map-view">
      <ForceCanvas data={data} selected={selected} onSelect={setSelected} mode={mode} />
      <div className="map-toolbar">
        <div className="segmented small">
          {MODES.map((m) => (
            <button key={m.id} className={mode === m.id ? 'on' : ''} title={m.hint} onClick={() => {
              setMode(m.id)
              setSelected(null)
            }}>
              {m.icon}<span>{m.label}</span>
            </button>
          ))}
        </div>
        <div className="chip-row">
          {KIND_FILTERS.filter((k) => presentKinds.has(k.id)).map((k) => (
            <button key={k.id} className={`chip ${kinds.has(k.id) ? 'on' : ''}`} onClick={() => {
              const next = new Set(kinds)
              if (next.has(k.id)) next.delete(k.id)
              else next.add(k.id)
              setKinds(next)
            }}>{k.label}</button>
          ))}
        </div>
        <button className="icon-btn" title="Re-index" disabled={building} onClick={() => void buildKnowledge()}>
          {building ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />}
        </button>
      </div>
      <div className="map-legend">
        <span>{MODES.find((m) => m.id === mode)?.hint}</span>
        <span className="muted">· {data.nodes.filter((n) => !n.hub).length} files{data.hidden > 0 ? ` (${data.hidden} with unique topics hidden)` : ''}</span>
        {building && <span className="muted">· indexing {progress.done}/{progress.total}</span>}
      </div>
      {selected !== null && <Inspector id={selected} analysis={analysis} onClose={() => setSelected(null)} onSelect={setSelected} />}
      {!building && data.nodes.length === 0 && (
        <div className="graph-empty muted">{Object.keys(knowledge).length === 0 ? 'Indexing your files…' : 'Not enough shared words yet. Add more notes, PDFs or documents and they will cluster here.'}</div>
      )}
    </div>
  )
}
