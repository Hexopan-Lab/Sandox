import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { baseName, dirName, formatTime, kindOf, parseTarget, resolveLink, stem, vaultUrl } from '../lib/files'
import { renderMarkdown, sectionOf, splitFrontmatter } from '../lib/markdown'
import { openPdf } from '../lib/pdf'
import { readForContext, useStore } from '../store'
import { FileIcon } from './Sidebar'

interface Hover {
  path: string
  target: string
  box: DOMRect
}

const PdfThumb = ({ path, page }: { path: string; page: number }): React.JSX.Element => {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    let alive = true
    let close: (() => Promise<void>) | null = null
    void openPdf(path).then(async (opened) => {
      close = opened.close
      if (!alive) return opened.close()
      const p = await opened.doc.getPage(Math.min(Math.max(1, page), opened.doc.numPages))
      const c = canvas.current
      if (c === null || !alive) return
      const viewport = p.getViewport({ scale: (720 / p.getViewport({ scale: 1 }).width) })
      c.width = viewport.width
      c.height = viewport.height
      await p.render({ canvas: c, viewport }).promise.catch(() => undefined)
    }).catch(() => undefined)
    return () => {
      alive = false
      void close?.()
    }
  }, [path, page])
  return <canvas ref={canvas} className="hover-pdf" />
}

const Body = ({ path, target }: { path: string; target: string }): React.JSX.Element => {
  const link = parseTarget(target)
  const kind = kindOf(path)
  const [html, setHtml] = useState<string | null>(null)
  useEffect(() => {
    if (kind !== 'markdown') return
    let alive = true
    readForContext(path).then((src) => {
      const { files, revisions } = useStore.getState()
      const body = sectionOf(splitFrontmatter(src).body, link.heading).split('\n').slice(0, 60).join('\n')
      if (alive) setHtml(renderMarkdown(body, { path, files, revs: revisions, embeds: false }))
    }, () => undefined)
    return () => {
      alive = false
    }
  }, [path, target])
  if (kind === 'markdown') return <div className="prose hover-note" dangerouslySetInnerHTML={{ __html: html ?? '' }} />
  if (kind === 'pdf') return <PdfThumb path={path} page={link.page ?? 1} />
  if (kind === 'video') return <video className="hover-media" src={`${vaultUrl(path)}#t=${link.time ?? 2}`} preload="metadata" muted />
  if (kind === 'image') return <img className="hover-media" src={vaultUrl(path)} alt="" />
  return <></>
}

// Rest the pointer on a link to look at what is behind it without opening it.
export const HoverCard = (): React.JSX.Element | null => {
  const [hover, setHover] = useState<Hover | null>(null)
  const [at, setAt] = useState<{ left: number; top: number } | null>(null)
  const card = useRef<HTMLDivElement>(null)
  const current = useRef<HTMLElement | null>(null)

  useEffect(() => {
    let timer = 0
    const clear = (): void => {
      window.clearTimeout(timer)
      current.current = null
      setHover(null)
    }
    const onOver = (e: MouseEvent): void => {
      const el = e.target as HTMLElement
      if (card.current?.contains(el) === true) return window.clearTimeout(timer)
      const link = el.closest?.<HTMLElement>('[data-target]') ?? null
      if (link === current.current) return
      window.clearTimeout(timer)
      current.current = link
      if (link === null) {
        timer = window.setTimeout(clear, 160)
        return
      }
      timer = window.setTimeout(() => {
        const { files, active, side } = useStore.getState()
        const target = link.dataset.target ?? ''
        const { file } = parseTarget(target)
        const from = (link.closest('.pane.side') === null ? active : side) ?? ''
        const path = file === '' ? null : resolveLink(file, files, from)
        if (path === null || !link.isConnected || !['markdown', 'pdf', 'video', 'image'].includes(kindOf(path))) return setHover(null)
        setHover({ path, target, box: link.getBoundingClientRect() })
      }, 420)
    }
    document.addEventListener('mouseover', onOver)
    document.addEventListener('mousedown', clear)
    document.addEventListener('keydown', clear)
    window.addEventListener('blur', clear)
    const onScroll = (e: Event): void => {
      if (card.current?.contains(e.target as Node) !== true) clear()
    }
    document.addEventListener('scroll', onScroll, true)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('mouseover', onOver)
      document.removeEventListener('mousedown', clear)
      document.removeEventListener('keydown', clear)
      window.removeEventListener('blur', clear)
      document.removeEventListener('scroll', onScroll, true)
    }
  }, [])

  useLayoutEffect(() => {
    if (hover === null) return setAt(null)
    const { box } = hover
    const below = window.innerHeight - box.bottom > 330 || box.top < 330
    setAt({ left: Math.min(Math.max(8, box.left), window.innerWidth - 392), top: below ? box.bottom + 6 : box.top - 306 })
  }, [hover])

  if (hover === null || at === null) return null
  const { page, time, heading } = parseTarget(hover.target)
  return (
    <div ref={card} className="hover-card" style={at} key={hover.target}>
      <div className="hover-head">
        <FileIcon path={hover.path} size={13} />
        <strong>{kindOf(hover.path) === 'markdown' ? stem(hover.path) : baseName(hover.path)}</strong>
        <span>{page !== null ? `page ${page}` : time !== null ? formatTime(time) : (heading ?? dirName(hover.path))}</span>
      </div>
      <div className="hover-body"><Body path={hover.path} target={hover.target} /></div>
    </div>
  )
}
