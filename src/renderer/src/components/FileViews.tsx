import DOMPurify from 'dompurify'
import { ChevronLeft, ChevronRight, Code2, Copy, ExternalLink, FileQuestion, FolderOpen, Loader2, Maximize2, Minus, MoveHorizontal, Play, Plus, Quote, Table2 } from 'lucide-react'
import { TextLayer, type PDFDocumentProxy } from 'pdfjs-dist'
import { useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type RefObject } from 'react'
import type { TexResult } from '@shared/types'
import { baseName, dirName, extOf, kindOf, linkNameFor, vaultUrl, type FileKind } from '../lib/files'
import { isMac } from '../lib/commands'
import { savedPosition, savePosition } from '../lib/player'
import { texToHtml } from '../lib/tex'
import { openPdf, type OpenPdf } from '../lib/pdf'
import { addToNote } from '../lib/quote'
import { openFile, reportError, saveNow, setContent, toast, useStore, type MdMode } from '../store'
import { Editor } from './Editor'

export const CodeView = ({ path, kind }: { path: string; kind: FileKind }): React.JSX.Element => {
  const doc = useStore((s) => s.docs[path])
  const fontSize = useStore((s) => s.settings?.editorFontSize ?? 15)
  if (doc === undefined) return <div className="empty-pane">Loading…</div>
  return (
    <div className={`editor-wrap ${kind === 'text' ? 'prose-width' : 'code-width'}`}>
      <Editor path={path} kind={kind} value={doc.content} onChange={(v) => setContent(path, v)} fontSize={kind === 'text' ? fontSize : fontSize - 1.5} readOnly={doc.readOnly} />
    </div>
  )
}

const parseCsv = (text: string, delimiter: string): string[][] => {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"'
        i++
      } else if (c === '"') quoted = false
      else field += c
    } else if (c === '"') quoted = true
    else if (c === delimiter) {
      row.push(field)
      field = ''
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else field += c
  }
  if (field !== '' || row.length > 0) {
    row.push(field)
    rows.push(row)
  }
  return rows
}

export const CsvView = ({ path }: { path: string }): React.JSX.Element => {
  const doc = useStore((s) => s.docs[path])
  const [source, setSource] = useState(false)
  const rows = useMemo(() => (doc === undefined ? [] : parseCsv(doc.content, extOf(path) === 'tsv' ? '\t' : ',')), [doc, path])
  if (doc === undefined) return <div className="empty-pane">Loading…</div>
  const [head = [], ...body] = rows
  return (
    <div className="csv-view">
      <div className="floating-toggle">
        <button className={!source ? 'on' : ''} onClick={() => setSource(false)}><Table2 size={14} /> Table</button>
        <button className={source ? 'on' : ''} onClick={() => setSource(true)}><Code2 size={14} /> Source</button>
      </div>
      {source ? (
        <CodeView path={path} kind="text" />
      ) : (
        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th className="row-num">#</th>
                {head.map((h, i) => <th key={i}>{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {body.slice(0, 5000).map((r, i) => (
                <tr key={i}>
                  <td className="row-num">{i + 1}</td>
                  {head.map((_h, j) => <td key={j}>{r[j] ?? ''}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
          {body.length > 5000 && <div className="muted pad">Showing 5,000 of {body.length.toLocaleString()} rows</div>}
        </div>
      )}
    </div>
  )
}

export const DocxView = ({ path }: { path: string }): React.JSX.Element => {
  const rev = useStore((s) => s.revisions[path] ?? 0)
  const [html, setHtml] = useState<string | null>(null)
  useEffect(() => {
    setHtml(null)
    window.sandox.vault.docx(path).then(
      (d) => setHtml(DOMPurify.sanitize(d.html)),
      (err: Error) => {
        reportError(err)
        setHtml('<p>Could not read this document.</p>')
      }
    )
  }, [path, rev])
  if (html === null) return <div className="empty-pane">Reading document…</div>
  return (
    <div className="preview-scroll docx-bg">
      <article className="prose docx-page" dangerouslySetInnerHTML={{ __html: html }} />
    </div>
  )
}

export const OtherView = ({ path }: { path: string }): React.JSX.Element => (
  <div className="empty-pane other-view">
    <FileQuestion size={44} strokeWidth={1.4} />
    <h3>{baseName(path)}</h3>
    <p className="muted">Sandox can’t preview .{extOf(path)} files yet.</p>
    <div className="row gap">
      <button className="btn" onClick={() => void window.sandox.vault.openExternal(path).catch(reportError)}>
        <ExternalLink size={14} /> Open in default app
      </button>
      <button className="btn ghost" onClick={() => void window.sandox.vault.reveal(path)}>
        <FolderOpen size={14} /> Reveal in folder
      </button>
    </div>
  </div>
)

const PdfPage = ({ doc, n, scale, base, onSeen }: { doc: PDFDocumentProxy; n: number; scale: number; base: { w: number; h: number }; onSeen: (n: number) => void }): React.JSX.Element => {
  const canvas = useRef<HTMLCanvasElement>(null)
  const wrap = useRef<HTMLDivElement>(null)
  const text = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(false)
  const [size, setSize] = useState(base)

  useEffect(() => {
    if (!visible) return
    let alive = true
    void doc.getPage(n).then((page) => {
      const vp = page.getViewport({ scale: 1 })
      if (alive) setSize({ w: vp.width, h: vp.height })
    })
    return () => {
      alive = false
    }
  }, [doc, n, visible])

  useEffect(() => {
    const el = wrap.current
    if (el === null) return
    const near = new IntersectionObserver(([entry]) => setVisible(entry?.isIntersecting ?? false), { rootMargin: '900px 0px' })
    const reading = new IntersectionObserver(([entry]) => entry?.isIntersecting === true && onSeen(n), { rootMargin: '-45% 0px -45% 0px' })
    near.observe(el)
    reading.observe(el)
    return () => {
      near.disconnect()
      reading.disconnect()
    }
  }, [n, onSeen])

  useEffect(() => {
    if (!visible || canvas.current === null || text.current === null) return
    const c = canvas.current
    const layerHost = text.current
    let cancelled = false
    let layer: TextLayer | null = null
    let task: { cancel: () => void; promise: Promise<void> } | null = null
    void doc.getPage(n).then((page) => {
      if (cancelled) return
      const vp = page.getViewport({ scale: scale * (window.devicePixelRatio || 1) })
      c.width = vp.width
      c.height = vp.height
      task = page.render({ canvas: c, viewport: vp })
      task.promise.catch(() => undefined)
      // The page is a picture; this invisible text on top of it is what can be selected, copied and quoted.
      layerHost.replaceChildren()
      layer = new TextLayer({ textContentSource: page.streamTextContent(), container: layerHost, viewport: page.getViewport({ scale }) })
      layer.render().catch(() => undefined)
    })
    return () => {
      cancelled = true
      task?.cancel()
      layer?.cancel()
      layerHost.replaceChildren()
      // NOTE: a page that scrolled away gives its pixels back; a long PDF would otherwise fill the memory
      c.width = 0
      c.height = 0
    }
  }, [visible, doc, n, scale])

  return (
    <div ref={wrap} className="pdf-page" data-page={n} style={{ width: size.w * scale, height: size.h * scale }}>
      <canvas ref={canvas} style={{ width: '100%', height: '100%' }} />
      <div ref={text} className="textLayer" style={{ '--total-scale-factor': scale, '--scale-factor': scale } as React.CSSProperties} />
    </div>
  )
}

// Stays on the same line of the same page when the page size changes, for example because a panel was opened next to it.
const KeepPlace = ({ scroller, scale }: { scroller: RefObject<HTMLDivElement | null>; scale: number }): null => {
  const place = useRef<{ page: HTMLElement; part: number } | null>(null)
  useEffect(() => {
    const el = scroller.current
    if (el === null) return
    const remember = (): void => {
      const page = [...el.querySelectorAll<HTMLElement>('.pdf-page')].find((p) => p.offsetTop + p.offsetHeight > el.scrollTop + 1)
      place.current = page === undefined ? null : { page, part: (el.scrollTop - page.offsetTop) / page.offsetHeight }
    }
    el.addEventListener('scroll', remember, { passive: true })
    return () => el.removeEventListener('scroll', remember)
  }, [scroller])
  useLayoutEffect(() => {
    const el = scroller.current
    if (el !== null && place.current !== null) el.scrollTop = place.current.page.offsetTop + place.current.part * place.current.page.offsetHeight
  }, [scale, scroller])
  return null
}

export const PdfView = ({ path, version = 0 }: { path: string; version?: number }): React.JSX.Element => {
  const rev = useStore((s) => s.revisions[path] ?? 0)
  const jump = useStore((s) => s.jump)
  const scroller = useRef<HTMLDivElement>(null)
  const [loaded, setLoaded] = useState<{ doc: PDFDocumentProxy; base: { w: number; h: number } } | null>(null)
  const [zoom, setZoom] = useState<number | null>(null)
  const [width, setWidth] = useState(0)
  const [page, setPage] = useState(1)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    let opened: OpenPdf | null = null
    setLoaded(null)
    setError(null)
    openPdf(path)
      .then(async (d) => {
        opened = d
        const vp = (await d.doc.getPage(1)).getViewport({ scale: 1 })
        if (alive) setLoaded({ doc: d.doc, base: { w: vp.width, h: vp.height } })
        else void d.close()
      })
      .catch((err: Error) => alive && setError(err.message))
    return () => {
      alive = false
      void opened?.close()
    }
  }, [path, rev, version])

  useEffect(() => {
    const el = scroller.current
    if (el === null) return
    const ro = new ResizeObserver(() => setWidth(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [loaded])

  const goTo = (n: number, smooth = false): void => {
    scroller.current?.querySelector(`[data-page="${n}"]`)?.scrollIntoView({ block: 'start', behavior: smooth ? 'smooth' : 'auto' })
  }

  const restored = useRef<PDFDocumentProxy | null>(null)
  useEffect(() => {
    if (loaded === null) return
    const wanted = jump !== null && jump.path === path && jump.page !== undefined ? jump.page : null
    if (wanted === null && restored.current === loaded.doc) return
    restored.current = loaded.doc
    if (wanted !== null) useStore.setState({ jump: null })
    const target = wanted ?? Math.round(savedPosition(`pdf:${path}`))
    if (target > 1 || wanted !== null) window.setTimeout(() => goTo(Math.min(target, loaded.doc.numPages)), 60)
  }, [loaded, jump, path])

  useEffect(() => {
    if (loaded !== null) savePosition(`pdf:${path}`, page)
  }, [page, loaded, path])

  const [picked, setPicked] = useState<{ x: number; y: number; text: string; page: number } | null>(null)
  useEffect(() => {
    const onSelect = (): void => {
      const selection = document.getSelection()
      const host = scroller.current
      if (host === null || selection === null || selection.isCollapsed || !host.contains(selection.anchorNode)) return setPicked(null)
      const words = selection.toString().replace(/-\n(?=\p{Ll})/gu, '').replace(/\s+/g, ' ').trim()
      const range = selection.getRangeAt(0)
      const start = range.startContainer
      const from = (start instanceof Element ? start : start.parentElement)?.closest<HTMLElement>('.pdf-page')?.dataset.page
      if (words === '' || from === undefined) return setPicked(null)
      const box = range.getBoundingClientRect()
      const outer = host.getBoundingClientRect()
      setPicked({ x: Math.min(outer.width - 120, Math.max(120, box.left + box.width / 2 - outer.left)), y: Math.max(8, box.top - outer.top - 42), text: words, page: Number(from) })
    }
    document.addEventListener('selectionchange', onSelect)
    return () => document.removeEventListener('selectionchange', onSelect)
  }, [])
  const quote = (): string => (picked === null ? '' : `> ${picked.text}\n> — [[${linkNameFor(path, useStore.getState().files)}#page=${picked.page}]]\n`)

  if (error !== null) return <div className="empty-pane">Could not open PDF: {error}</div>
  if (loaded === null) return <div className="empty-pane">Opening PDF…</div>
  const fit = width > 0 ? Math.min(2, Math.max(0.4, (width - 56) / loaded.base.w)) : 1
  const scale = zoom ?? fit
  const pages = loaded.doc.numPages
  return (
    <div className="pdf-view">
      <KeepPlace scroller={scroller} scale={scale} />
      <div className="floating-toggle">
        <button title="Previous page" onClick={() => goTo(Math.max(1, page - 1))}><ChevronLeft size={14} /></button>
        <span className="zoom-label">{page} / {pages}</span>
        <button title="Next page" onClick={() => goTo(Math.min(pages, page + 1))}><ChevronRight size={14} /></button>
        <i className="toggle-sep" />
        <button title="Zoom out" onClick={() => setZoom(Math.max(0.4, scale - 0.15))}><Minus size={14} /></button>
        <span className="zoom-label">{Math.round(scale * 100)}%</span>
        <button title="Zoom in" onClick={() => setZoom(Math.min(4, scale + 0.15))}><Plus size={14} /></button>
        <button title="Fit width" className={zoom === null ? 'on' : ''} onClick={() => setZoom(null)}><MoveHorizontal size={14} /></button>
      </div>
      {picked !== null && (
        <div className="pick-bar" style={{ left: picked.x, top: picked.y }} onMouseDown={(e) => e.preventDefault()}>
          <button onClick={() => void addToNote(quote()).then(() => document.getSelection()?.removeAllRanges())}><Quote size={13} /> Quote in note</button>
          <button onClick={() => void navigator.clipboard.writeText(quote()).then(() => toast('Quote copied with a link to the page'))}><Copy size={13} /> Copy</button>
        </div>
      )}
      <div className="pdf-scroll" ref={scroller}>
        {Array.from({ length: pages }, (_v, i) => <PdfPage key={i} doc={loaded.doc} n={i + 1} scale={scale} base={loaded.base} onSeen={setPage} />)}
      </div>
    </div>
  )
}

export const ImageView = ({ path }: { path: string }): React.JSX.Element => {
  const rev = useStore((s) => s.revisions[path] ?? 0)
  const files = useStore((s) => s.files)
  const frame = useRef<HTMLDivElement>(null)
  const [zoom, setZoom] = useState<number | null>(null)
  const [natural, setNatural] = useState({ w: 0, h: 0 })
  const siblings = useMemo(() => files.filter((f) => dirName(f) === dirName(path) && kindOf(f) === 'image'), [files, path])
  const at = siblings.indexOf(path)

  useEffect(() => setZoom(null), [path])

  const fitScale = (): number => {
    const el = frame.current
    return el === null || natural.w === 0 ? 1 : Math.min(1, (el.clientWidth - 48) / natural.w, (el.clientHeight - 48) / natural.h)
  }
  const step = (delta: number): void => {
    const next = siblings[(at + delta + siblings.length) % siblings.length]
    if (next !== undefined && next !== path) void openFile(next)
  }

  useEffect(() => {
    const el = frame.current
    if (el === null) return
    const onWheel = (e: WheelEvent): void => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      setZoom((z) => Math.min(8, Math.max(0.05, (z ?? fitScale()) * Math.exp(-e.deltaY * 0.01))))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [natural])

  return (
    <div
      className="image-view"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight') step(1)
        else if (e.key === 'ArrowLeft') step(-1)
        else if (e.key === '0') setZoom(null)
        else if (e.key === '1') setZoom(1)
      }}
    >
      <div className="floating-toggle">
        {siblings.length > 1 && (
          <>
            <button title="Previous image (←)" onClick={() => step(-1)}><ChevronLeft size={14} /></button>
            <span className="zoom-label">{at + 1} / {siblings.length}</span>
            <button title="Next image (→)" onClick={() => step(1)}><ChevronRight size={14} /></button>
            <i className="toggle-sep" />
          </>
        )}
        <button title="Zoom out" onClick={() => setZoom(Math.max(0.05, (zoom ?? fitScale()) / 1.25))}><Minus size={14} /></button>
        <span className="zoom-label">{Math.round((zoom ?? fitScale()) * 100)}%</span>
        <button title="Zoom in" onClick={() => setZoom(Math.min(8, (zoom ?? fitScale()) * 1.25))}><Plus size={14} /></button>
        <button title="Fit (0)" className={zoom === null ? 'on' : ''} onClick={() => setZoom(null)}><Maximize2 size={13} /></button>
      </div>
      <div className="image-scroll" ref={frame}>
        <img
          src={vaultUrl(path, rev)}
          alt={baseName(path)}
          draggable={false}
          className={zoom === null ? 'fit' : ''}
          style={zoom === null ? undefined : { width: natural.w * zoom, height: natural.h * zoom }}
          onLoad={(e) => setNatural({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
          onDoubleClick={() => setZoom(zoom === null ? 1 : null)}
        />
      </div>
    </div>
  )
}

const TexPreview = ({ path, content }: { path: string; content: string }): React.JSX.Element => {
  const files = useStore((s) => s.files)
  const deferred = useDeferredValue(content)
  const html = useMemo(() => texToHtml(deferred, path, files), [deferred, path, files])
  const onClick = (e: MouseEvent<HTMLDivElement>): void => {
    const link = (e.target as HTMLElement).closest('a')
    if (link?.dataset.href === undefined) return
    e.preventDefault()
    void window.sandox.openUrl(link.dataset.href)
  }
  return (
    <div className="preview-scroll">
      <article className="prose tex-prose" onClick={onClick} dangerouslySetInnerHTML={{ __html: html }} />
    </div>
  )
}

export const TexView = ({ path, mode }: { path: string; mode: MdMode }): React.JSX.Element => {
  const doc = useStore((s) => s.docs[path])
  const fontSize = useStore((s) => s.settings?.editorFontSize ?? 15)
  const [result, setResult] = useState<TexResult | null>(null)
  const [show, setShow] = useState<'draft' | 'pdf' | 'log'>('draft')
  const [busy, setBusy] = useState(false)
  const [version, setVersion] = useState(0)
  const compiling = useRef(false)

  const compile = async (): Promise<void> => {
    if (compiling.current) return
    compiling.current = true
    setBusy(true)
    try {
      await saveNow(path)
      const r = await window.sandox.tex.compile(path)
      setResult(r)
      setVersion((v) => v + 1)
      setShow(r.ok && r.pdf !== null ? 'pdf' : 'log')
    } catch (err) {
      reportError(err)
    } finally {
      compiling.current = false
      setBusy(false)
    }
  }

  useEffect(() => {
    const run = (): void => void compile()
    window.addEventListener('sandox:compile', run)
    return () => window.removeEventListener('sandox:compile', run)
  }, [path])

  useEffect(() => {
    setResult(null)
    setShow('draft')
  }, [path])

  if (doc === undefined) return <div className="empty-pane">Loading…</div>
  const editor = (
    <div className="editor-wrap code-width">
      <Editor path={path} kind="tex" value={doc.content} onChange={(v) => setContent(path, v)} fontSize={fontSize - 1} readOnly={doc.readOnly} />
    </div>
  )
  if (mode === 'edit') return editor
  const preview = (
    <div className="tex-preview">
      <div className="floating-toggle">
        <button className={show === 'draft' ? 'on' : ''} title="Instant preview, rendered as you type" onClick={() => setShow('draft')}>Draft</button>
        {result?.pdf != null && <button className={show === 'pdf' ? 'on' : ''} onClick={() => setShow('pdf')}>PDF</button>}
        {result !== null && <button className={show === 'log' ? 'on' : ''} onClick={() => setShow('log')}>{result.ok ? 'Log' : 'Errors'}</button>}
        <i className="toggle-sep" />
        <button title={`Compile with your TeX install (${isMac ? '⌘B' : 'Ctrl B'})`} disabled={busy} onClick={() => void compile()}>
          {busy ? <Loader2 size={13} className="spin" /> : <Play size={13} />} Compile
        </button>
      </div>
      {show === 'pdf' && result?.pdf != null ? (
        <PdfView path={result.pdf} version={version} />
      ) : show === 'log' && result !== null ? (
        <pre className="tex-log">{result.engine !== null && `${result.engine}\n\n`}{result.log}</pre>
      ) : (
        <TexPreview path={path} content={doc.content} />
      )}
    </div>
  )
  if (mode === 'preview') return preview
  return (
    <div className="split">
      <div className="split-pane">{editor}</div>
      <div className="split-pane split-preview">{preview}</div>
    </div>
  )
}
