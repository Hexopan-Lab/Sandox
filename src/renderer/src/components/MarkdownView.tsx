import { ArrowUpRight, Link2 } from 'lucide-react'
import { useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, type MouseEvent } from 'react'
import { toggleTaskAt } from '@shared/tasks'
import { fillEmbeds, followElement } from '../lib/embeds'
import { resolveLink, stem } from '../lib/files'
import { openByUser } from '../lib/links'
import { renderMarkdown, splitFrontmatter } from '../lib/markdown'
import { patchHtml } from '../lib/patch'
import { setContent, useStore, type MdMode } from '../store'
import { Editor } from './Editor'

const formatValue = (v: unknown): string =>
  Array.isArray(v) ? v.map(formatValue).join(', ') : v instanceof Date ? v.toISOString().slice(0, 10) : typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v)

const Properties = ({ data }: { data: Record<string, unknown> }): React.JSX.Element | null => {
  const entries = Object.entries(data)
  if (entries.length === 0) return null
  return (
    <div className="properties">
      {entries.map(([k, v]) => (
        <div className="property" key={k}>
          <span className="property-key">{k}</span>
          <span className="property-value">
            {Array.isArray(v) ? v.map((item, i) => <span className="pill" key={i}>{formatValue(item)}</span>) : formatValue(v)}
          </span>
        </div>
      ))}
    </div>
  )
}

export const Preview = ({ path, content }: { path: string; content: string }): React.JSX.Element => {
  const files = useStore((s) => s.files)
  const revs = useStore((s) => s.revisions)
  const container = useRef<HTMLDivElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const jump = useStore((s) => s.jump)
  const deferred = useDeferredValue(content)
  const fm = useMemo(() => splitFrontmatter(deferred), [deferred])
  const html = useMemo(() => {
    const line = deferred.slice(0, deferred.length - fm.body.length).split('\n').length - 1
    return renderMarkdown(fm.body, { path, files, revs, line })
  }, [deferred, fm.body, path, files, revs])

  useLayoutEffect(() => {
    if (body.current === null) return
    patchHtml(body.current, html)
    return fillEmbeds(body.current, path)
  }, [html, path])

  useEffect(() => {
    if (jump === null || jump.path !== path || jump.heading === undefined) return
    const headings = [...(body.current?.querySelectorAll(':is(h1, h2, h3, h4, h5, h6)') ?? [])].filter((h) => h.closest('.embed-note, .callout') === null)
    headings[jump.heading]?.scrollIntoView({ block: 'start', behavior: 'smooth' })
    useStore.setState({ jump: null })
  }, [jump, path])

  const onClick = (e: MouseEvent<HTMLDivElement>): void => {
    const el = e.target as HTMLElement
    if (el instanceof HTMLInputElement && el.classList.contains('task')) {
      if (el.dataset.line !== undefined && content === deferred) setContent(path, toggleTaskAt(content, Number(el.dataset.line)))
      else e.preventDefault()
      return
    }
    const link = el.closest('a')
    if (link === null) return
    e.preventDefault()
    followElement(link, path, e.metaKey || e.ctrlKey)
  }

  return (
    <div className="preview-scroll">
      <article className="prose" ref={container} onClick={onClick}>
        {fm.error !== null && <div className="callout" data-callout="warning"><div className="callout-title">Invalid frontmatter</div><div className="callout-body">{fm.error}</div></div>}
        {fm.data !== null && <Properties data={fm.data} />}
        <div className="md-body" ref={body} />
        <Backlinks path={path} />
      </article>
    </div>
  )
}

const Backlinks = ({ path }: { path: string }): React.JSX.Element | null => {
  const index = useStore((s) => s.index)
  const files = useStore((s) => s.files)
  const backlinks = useMemo(
    () => index.filter((e) => e.path !== path && e.links.some((l) => resolveLink(l, files, e.path) === path)).map((e) => e.path),
    [index, files, path]
  )
  if (backlinks.length === 0) return null
  return (
    <section className="backlinks">
      <div className="backlinks-title">
        <Link2 size={14} /> {backlinks.length} linked mention{backlinks.length === 1 ? '' : 's'}
      </div>
      {backlinks.map((b) => (
        <button key={b} className="backlink" onClick={() => void openByUser(b)}>
          <span>{stem(b)}</span>
          <span className="backlink-path">{b.includes('/') ? b.slice(0, b.lastIndexOf('/')) : ''}</span>
          <ArrowUpRight size={13} />
        </button>
      ))}
    </section>
  )
}

export const MarkdownView = ({ path, mode }: { path: string; mode: MdMode }): React.JSX.Element => {
  const doc = useStore((s) => s.docs[path])
  const fontSize = useStore((s) => s.settings?.editorFontSize ?? 15)
  const live = useStore((s) => s.settings?.livePreview ?? true)
  if (doc === undefined) return <div className="empty-pane">Loading…</div>
  const editor = (
    <div className="editor-wrap prose-width">
      <Editor path={path} kind="markdown" value={doc.content} onChange={(v) => setContent(path, v)} fontSize={fontSize} livePreview={live && mode === 'edit'} readOnly={doc.readOnly} />
    </div>
  )
  if (mode === 'edit') return editor
  if (mode === 'preview') return <Preview path={path} content={doc.content} />
  return (
    <div className="split">
      <div className="split-pane">{editor}</div>
      <div className="split-pane split-preview">
        <Preview path={path} content={doc.content} />
      </div>
    </div>
  )
}
