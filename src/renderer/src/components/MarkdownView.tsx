import { ArrowUpRight, Link2 } from 'lucide-react'
import { useDeferredValue, useEffect, useMemo, useRef, type MouseEvent } from 'react'
import { parseTarget, resolveLink, stem } from '../lib/files'
import { openByUser, openTarget } from '../lib/links'
import { renderMarkdown, sectionOf, splitFrontmatter, toggleTask } from '../lib/markdown'
import { readForContext, setContent, setUi, useStore, type MdMode } from '../store'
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
  const rev = useStore((s) => Object.values(s.revisions).reduce((a, b) => a + b, 0))
  const container = useRef<HTMLDivElement>(null)
  const jump = useStore((s) => s.jump)
  const deferred = useDeferredValue(content)
  const fm = useMemo(() => splitFrontmatter(deferred), [deferred])

  useEffect(() => {
    if (jump === null || jump.path !== path || jump.heading === undefined) return
    container.current?.querySelectorAll('.md-body :is(h1, h2, h3, h4, h5, h6)')[jump.heading]?.scrollIntoView({ block: 'start', behavior: 'smooth' })
    useStore.setState({ jump: null })
  }, [jump, path])
  const html = useMemo(() => renderMarkdown(fm.body, { path, files, rev }), [fm.body, path, files, rev])

  useEffect(() => {
    const root = container.current
    if (root === null) return
    let alive = true
    root.querySelectorAll<HTMLElement>('.embed-note[data-embed]').forEach((el) => {
      const link = parseTarget(el.dataset.embed ?? '')
      const resolved = resolveLink(link.file, files, path)
      if (resolved === null || resolved === path) return
      readForContext(resolved).then(
        (src) => {
          if (!alive || el.querySelector('.embed-body') !== null) return
          const body = document.createElement('span')
          body.className = 'embed-body'
          body.innerHTML = renderMarkdown(sectionOf(splitFrontmatter(src).body, link.heading), { path: resolved, files, rev, embeds: false })
          body.querySelectorAll('input.task').forEach((box) => box.setAttribute('disabled', ''))
          el.append(body)
        },
        () => undefined
      )
    })
    return () => {
      alive = false
    }
  }, [html, files, path, rev])

  const onClick = (e: MouseEvent<HTMLDivElement>): void => {
    const el = e.target as HTMLElement
    if (el instanceof HTMLInputElement && el.classList.contains('task')) {
      const boxes = [...(container.current?.querySelectorAll('input.task') ?? [])].filter((box) => box.closest('.embed-note') === null)
      if (boxes.includes(el)) setContent(path, toggleTask(content, boxes.indexOf(el)))
      return
    }
    const link = el.closest('a')
    if (link === null) return
    e.preventDefault()
    if (link.dataset.href !== undefined) void window.sandox.openUrl(link.dataset.href)
    else if (link.dataset.target !== undefined) void openTarget(link.dataset.target, path)
    else if (link.dataset.tag !== undefined) {
      setUi({ leftPanel: 'search', searchQuery: `#${link.dataset.tag}` })
    }
  }

  return (
    <div className="preview-scroll">
      <article className="prose" ref={container} onClick={onClick}>
        {fm.error !== null && <div className="callout" data-callout="warning"><div className="callout-title">Invalid frontmatter</div><div className="callout-body">{fm.error}</div></div>}
        {fm.data !== null && <Properties data={fm.data} />}
        <div className="md-body" dangerouslySetInnerHTML={{ __html: html }} />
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
  if (doc === undefined) return <div className="empty-pane">Loading…</div>
  const editor = (
    <div className="editor-wrap prose-width">
      <Editor path={path} kind="markdown" value={doc.content} onChange={(v) => setContent(path, v)} fontSize={fontSize} />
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
