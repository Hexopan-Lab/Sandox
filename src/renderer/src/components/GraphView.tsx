import { forceCenter, forceCollide, forceLink, forceManyBody, forceSimulation, type SimulationLinkDatum, type SimulationNodeDatum } from 'd3-force'
import { useEffect, useMemo, useRef, useState } from 'react'
import { baseName, kindOf, resolveLink, stem, type FileKind } from '../lib/files'
import { openByUser } from '../lib/links'
import { useStore } from '../store'

interface GNode extends SimulationNodeDatum {
  id: string
  label: string
  degree: number
  tagNode: boolean
  group: Group
}

type Group = 'note' | 'document' | 'media' | 'file' | 'tag'

const GROUPS: { id: Group; label: string; color: string }[] = [
  { id: 'note', label: 'Notes', color: '--accent' },
  { id: 'document', label: 'Documents', color: '--danger' },
  { id: 'media', label: 'Video and audio', color: '--ok' },
  { id: 'file', label: 'Other files', color: '--muted' },
  { id: 'tag', label: 'Tags', color: '--amber' }
]

const groupOf = (kind: FileKind): Group =>
  kind === 'markdown' ? 'note' : kind === 'pdf' || kind === 'docx' || kind === 'tex' ? 'document' : kind === 'video' || kind === 'audio' ? 'media' : 'file'

type GLink = SimulationLinkDatum<GNode>

const cssVar = (name: string): string => getComputedStyle(document.documentElement).getPropertyValue(name).trim()

export const GraphView = (): React.JSX.Element => {
  const index = useStore((s) => s.index)
  const files = useStore((s) => s.files)
  const tabs = useStore((s) => s.tabs)
  const [showTags, setShowTags] = useState(false)
  const canvas = useRef<HTMLCanvasElement>(null)

  const graph = useMemo(() => {
    const nodes = new Map<string, GNode>()
    const links: { source: string; target: string }[] = []
    for (const e of index) nodes.set(e.path, { id: e.path, label: stem(e.path), degree: 0, tagNode: false, group: 'note' })
    for (const e of index) {
      const seen = new Set<string>()
      for (const l of e.links) {
        const target = resolveLink(l, files, e.path)
        if (target === null || target === e.path || seen.has(target)) continue
        seen.add(target)
        // NOTE: a PDF, video or recording becomes part of the graph as soon as a note links to it
        if (!nodes.has(target)) nodes.set(target, { id: target, label: baseName(target), degree: 0, tagNode: false, group: groupOf(kindOf(target)) })
        links.push({ source: e.path, target })
      }
      if (showTags) {
        for (const tag of e.tags) {
          const id = `#${tag}`
          if (!nodes.has(id)) nodes.set(id, { id, label: id, degree: 0, tagNode: true, group: 'tag' })
          links.push({ source: e.path, target: id })
        }
      }
    }
    for (const l of links) {
      const s = nodes.get(l.source)
      const t = nodes.get(l.target)
      if (s !== undefined) s.degree++
      if (t !== undefined) t.degree++
    }
    return { nodes: [...nodes.values()], links }
  }, [index, files, showTags])

  useEffect(() => {
    const c = canvas.current
    if (c === null) return
    const ctx = c.getContext('2d')
    if (ctx === null) return
    const nodes = graph.nodes.map((n) => ({ ...n }))
    const links: GLink[] = graph.links.map((l) => ({ ...l }))
    const view = { x: 0, y: 0, k: 1 }
    let hover: GNode | null = null
    let fitted = false
    let drag: { node: GNode | null; sx: number; sy: number; vx: number; vy: number; moved: boolean } | null = null
    const fill = Object.fromEntries(GROUPS.map((g) => [g.id, cssVar(g.color)])) as Record<Group, string>
    const colors = {
      node: cssVar('--accent'),
      link: cssVar('--graph-link'),
      text: cssVar('--muted'),
      strong: cssVar('--text-strong'),
      open: cssVar('--amber')
    }
    const openSet = new Set(tabs)

    const resize = (): void => {
      const r = c.getBoundingClientRect()
      const ratio = window.devicePixelRatio || 1
      c.width = r.width * ratio
      c.height = r.height * ratio
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
      draw()
    }

    const radius = (n: GNode): number => 3.5 + Math.sqrt(n.degree) * 2.2

    const neighbours = (n: GNode | null): Set<string> => {
      const set = new Set<string>()
      if (n === null) return set
      for (const l of links) {
        const s = l.source as GNode
        const t = l.target as GNode
        if (s.id === n.id) set.add(t.id)
        if (t.id === n.id) set.add(s.id)
      }
      return set
    }

    const draw = (): void => {
      const r = c.getBoundingClientRect()
      ctx.save()
      ctx.clearRect(0, 0, r.width, r.height)
      ctx.translate(r.width / 2 + view.x, r.height / 2 + view.y)
      ctx.scale(view.k, view.k)
      const near = neighbours(hover)
      ctx.lineWidth = 1 / view.k
      for (const l of links) {
        const s = l.source as GNode
        const t = l.target as GNode
        const lit = hover !== null && (s.id === hover.id || t.id === hover.id)
        ctx.strokeStyle = lit ? colors.node : colors.link
        ctx.globalAlpha = hover === null || lit ? 1 : 0.35
        ctx.beginPath()
        ctx.moveTo(s.x ?? 0, s.y ?? 0)
        ctx.lineTo(t.x ?? 0, t.y ?? 0)
        ctx.stroke()
      }
      for (const n of nodes) {
        const dim = hover !== null && hover.id !== n.id && !near.has(n.id)
        ctx.globalAlpha = dim ? 0.25 : 1
        ctx.fillStyle = fill[n.group]
        ctx.beginPath()
        ctx.arc(n.x ?? 0, n.y ?? 0, radius(n), 0, Math.PI * 2)
        ctx.fill()
        if (openSet.has(n.id)) {
          ctx.strokeStyle = colors.open
          ctx.lineWidth = 2 / view.k
          ctx.beginPath()
          ctx.arc(n.x ?? 0, n.y ?? 0, radius(n) + 3 / view.k, 0, Math.PI * 2)
          ctx.stroke()
        }
        if (view.k > 0.8 || n.degree > 3 || hover?.id === n.id || near.has(n.id)) {
          ctx.fillStyle = hover?.id === n.id ? colors.strong : colors.text
          ctx.font = `${hover?.id === n.id ? 600 : 500} ${12 / Math.max(view.k, 0.8)}px ui-sans-serif, -apple-system, system-ui`
          ctx.textAlign = 'center'
          ctx.fillText(n.label, n.x ?? 0, (n.y ?? 0) + radius(n) + 13 / Math.max(view.k, 0.8))
        }
      }
      ctx.restore()
    }

    const sim = forceSimulation<GNode>(nodes)
      .force('link', forceLink<GNode, GLink>(links).id((d) => d.id).distance(60).strength(0.5))
      .force('charge', forceManyBody<GNode>().strength(-140))
      .force('center', forceCenter(0, 0))
      .force('collide', forceCollide<GNode>().radius((d) => radius(d) + 6))
      .on('tick', () => {
        // NOTE: the view keeps following the layout while it settles, and stops as soon as the user pans, zooms or drags
        if (!fitted && sim.alpha() < 0.3) fit()
        draw()
      })

    const fit = (): void => {
      if (nodes.length === 0) return
      const r = c.getBoundingClientRect()
      const xs = nodes.map((n) => n.x ?? 0)
      const ys = nodes.map((n) => n.y ?? 0)
      const w = Math.max(...xs) - Math.min(...xs) + 160
      const h = Math.max(...ys) - Math.min(...ys) + 160
      view.k = Math.min(2.4, Math.max(0.3, Math.min(r.width / w, r.height / h)))
      view.x = -((Math.max(...xs) + Math.min(...xs)) / 2) * view.k
      view.y = -((Math.max(...ys) + Math.min(...ys)) / 2) * view.k
    }

    const toWorld = (ev: { clientX: number; clientY: number }): { x: number; y: number } => {
      const r = c.getBoundingClientRect()
      return { x: (ev.clientX - r.left - r.width / 2 - view.x) / view.k, y: (ev.clientY - r.top - r.height / 2 - view.y) / view.k }
    }
    const pick = (ev: MouseEvent): GNode | null => {
      const p = toWorld(ev)
      let best: GNode | null = null
      let bestD = Infinity
      for (const n of nodes) {
        const d = Math.hypot((n.x ?? 0) - p.x, (n.y ?? 0) - p.y)
        if (d < radius(n) + 6 / view.k && d < bestD) {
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
        sim.alphaTarget(0.3).restart()
      }
    }
    const onMove = (ev: MouseEvent): void => {
      if (drag === null) {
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
      if (drag?.node !== null && drag?.node !== undefined) {
        if (!drag.moved && !drag.node.tagNode) void openByUser(drag.node.id)
        drag.node.fx = null
        drag.node.fy = null
        sim.alphaTarget(0)
      }
      drag = null
    }
    const onWheel = (ev: WheelEvent): void => {
      ev.preventDefault()
      fitted = true
      const r = c.getBoundingClientRect()
      const mx = ev.clientX - r.left - r.width / 2
      const my = ev.clientY - r.top - r.height / 2
      const k = Math.min(4, Math.max(0.2, view.k * Math.exp(-ev.deltaY * 0.0015)))
      view.x = mx - ((mx - view.x) * k) / view.k
      view.y = my - ((my - view.y) * k) / view.k
      view.k = k
      draw()
    }

    const ro = new ResizeObserver(resize)
    ro.observe(c)
    c.addEventListener('mousedown', onDown)
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    c.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      sim.stop()
      ro.disconnect()
      c.removeEventListener('mousedown', onDown)
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      c.removeEventListener('wheel', onWheel)
    }
  }, [graph, tabs])

  return (
    <div className="graph-view">
      <canvas ref={canvas} />
      <div className="floating-toggle graph-controls">
        <span className="zoom-label">{graph.nodes.filter((n) => !n.tagNode).length} files · {graph.links.length} links</span>
        {GROUPS.filter((g) => graph.nodes.some((n) => n.group === g.id)).map((g) => (
          <span key={g.id} className="graph-key"><i style={{ background: `var(${g.color})` }} />{g.label}</span>
        ))}
        <label className="check">
          <input type="checkbox" checked={showTags} onChange={(e) => setShowTags(e.target.checked)} /> Tags
        </label>
      </div>
      {graph.nodes.length === 0 && <div className="graph-empty muted">No notes yet. Link notes with [[wikilinks]] to grow your graph.</div>}
    </div>
  )
}
