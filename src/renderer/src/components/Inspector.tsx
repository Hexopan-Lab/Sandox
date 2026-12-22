import { Link2, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import type { Mention } from '@shared/types'
import { baseName, dirName, isViewTab, kindOf, linkNameFor, resolveLink } from '../lib/files'
import { buildKnowledge, fileLabel, useAnalysis } from '../lib/knowledge'
import { openByUser, openHit } from '../lib/links'
import { headingsOf, wordCount, type Heading } from '../lib/markdown'
import { texHeadings } from '../lib/tex'
import { editText, jumpTo, reportError, setUi, useStore } from '../store'
import { revealLine } from './Editor'
import { FileIcon } from './Sidebar'

export const formatSize = (bytes: number): string =>
  bytes < 1024 ? `${bytes} B` : bytes < 1024 ** 2 ? `${(bytes / 1024).toFixed(0)} KB` : bytes < 1024 ** 3 ? `${(bytes / 1024 ** 2).toFixed(1)} MB` : `${(bytes / 1024 ** 3).toFixed(2)} GB`

export const ago = (ms: number): string => {
  const s = (Date.now() - ms) / 1000
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86_400) return `${Math.floor(s / 3600)} h ago`
  if (s < 86_400 * 7) return `${Math.floor(s / 86_400)} d ago`
  return new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
}

const FileRow = ({ path, note }: { path: string; note?: string }): React.JSX.Element => (
  <button className="insp-row" title={path} data-target={path} onClick={(e) => void openByUser(path, { side: e.metaKey || e.ctrlKey })}>
    <FileIcon path={path} size={14} />
    <span>{fileLabel(path)}</span>
    {note !== undefined && <em>{note}</em>}
  </button>
)

const Section = ({ title, count, children }: { title: string; count?: number; children: React.ReactNode }): React.JSX.Element => (
  <section className="insp-section">
    <h4>{title}{count !== undefined && <span>{count}</span>}</h4>
    {children}
  </section>
)

const Outline = ({ path, headings }: { path: string; headings: Heading[] }): React.JSX.Element => {
  const top = Math.min(...headings.map((h) => h.level))
  return (
    <Section title="Outline">
      {headings.map((h, i) => (
        <button
          key={`${h.line}-${h.text}`}
          className={`insp-heading ${h.level === top ? 'top' : ''}`}
          style={{ paddingLeft: 10 + (h.level - top) * 12 }}
          onClick={() => {
            revealLine(path, h.line)
            jumpTo({ path, heading: i })
          }}
        >
          {h.text}
        </button>
      ))}
    </Section>
  )
}

const useMentions = (path: string | null, on: boolean): Mention[] => {
  const index = useStore((s) => s.index)
  const [found, setFound] = useState<Mention[]>([])
  useEffect(() => setFound([]), [path])
  useEffect(() => {
    if (path === null || !on || kindOf(path) !== 'markdown') return
    let alive = true
    const timer = window.setTimeout(() => void window.sandox.vault.mentions(path).then((list) => alive && setFound(list), () => undefined), 400)
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [path, on, index])
  return found
}

// Turns a mention into a link, but only if the words are still where they were found.
const linkMention = (m: Mention, to: string): Promise<void> =>
  editText(m.path, (src) => {
    const lines = src.split('\n')
    const line = lines[m.line] ?? ''
    if (line.slice(m.column, m.column + m.match.length) !== m.match) return src
    const name = linkNameFor(to, useStore.getState().files, m.path)
    lines[m.line] = `${line.slice(0, m.column)}[[${name === m.match ? name : `${name}|${m.match}`}]]${line.slice(m.column + m.match.length)}`
    return lines.join('\n')
  }).catch(reportError)

export const Inspector = (): React.JSX.Element | null => {
  const open = useStore((s) => s.inspector && !s.ask)
  const active = useStore((s) => s.active)
  const path = active === null || isViewTab(active) ? null : active
  const doc = useStore((s) => (path === null ? undefined : s.docs[path]))
  const meta = useStore((s) => (path === null ? undefined : s.meta[path]))
  const index = useStore((s) => s.index)
  const files = useStore((s) => s.files)
  const allMeta = useStore((s) => s.meta)
  const analysis = useAnalysis()
  const kind = path === null ? 'other' : kindOf(path)

  useEffect(() => {
    if (!open) return
    const timer = window.setTimeout(() => void buildKnowledge(), 800)
    return () => window.clearTimeout(timer)
  }, [open, files, allMeta])

  const headings = useMemo(() => (doc === undefined ? [] : kind === 'markdown' ? headingsOf(doc.content) : kind === 'tex' ? texHeadings(doc.content) : []), [doc, kind])
  const backlinks = useMemo(
    () => (path === null ? [] : index.filter((e) => e.path !== path && e.links.some((l) => resolveLink(l, files, e.path) === path)).map((e) => e.path)),
    [index, files, path]
  )
  const outgoing = useMemo(() => {
    const entry = path === null ? undefined : index.find((e) => e.path === path)
    return entry === undefined ? [] : [...new Set(entry.links.map((l) => resolveLink(l, files, entry.path)).filter((l): l is string => l !== null && l !== path))]
  }, [index, files, path])
  const words = useMemo(() => (doc === undefined || kind !== 'markdown' ? null : wordCount(doc.content)), [doc, kind])

  const mentions = useMentions(path, open)
  if (!open) return null
  const related = path === null ? [] : (analysis.neighbours[path] ?? []).filter((r) => !outgoing.includes(r.path) && !backlinks.includes(r.path)).slice(0, 5)
  const keywords = path === null ? [] : (analysis.keywords[path] ?? []).slice(0, 8)

  return (
    <aside className="inspector">
      <div className="insp-head">
        <span>{path === null ? 'Details' : fileLabel(path)}</span>
        <button className="icon-btn" title="Close" onClick={() => setUi({ inspector: false })}><X size={14} /></button>
      </div>
      {path === null ? (
        <div className="insp-empty">Open a file to see its outline, links and related files.</div>
      ) : (
        <div className="insp-body">
          {headings.length > 1 && <Outline path={path} headings={headings} />}
          {backlinks.length > 0 && (
            <Section title="Linked from" count={backlinks.length}>
              {backlinks.map((b) => <FileRow key={b} path={b} />)}
            </Section>
          )}
          {outgoing.length > 0 && (
            <Section title="Links to" count={outgoing.length}>
              {outgoing.map((o) => <FileRow key={o} path={o} />)}
            </Section>
          )}
          {mentions.length > 0 && (
            <Section title="Mentioned without a link" count={mentions.length}>
              {mentions.map((m) => (
                <div key={m.path} className="insp-mention">
                  <button title={m.path} onClick={(e) => void openHit({ path: m.path, line: m.line + 1, text: m.text }, e.metaKey || e.ctrlKey)}>
                    <strong>{fileLabel(m.path)}</strong>
                    <em dir="auto">{m.text}</em>
                  </button>
                  <button className="icon-btn tiny" title="Make this a link" onClick={() => path !== null && void linkMention(m, path)}><Link2 size={13} /></button>
                </div>
              ))}
            </Section>
          )}
          {related.length > 0 && (
            <Section title="Related">
              {related.map((r) => <FileRow key={r.path} path={r.path} note={`${Math.round(r.score * 100)}%`} />)}
            </Section>
          )}
          {keywords.length > 0 && (
            <Section title="Keywords">
              <div className="kw-row insp-pad">
                {keywords.map((k) => <button key={k} className="kw" onClick={() => setUi({ leftPanel: 'search', searchQuery: k })}>{k}</button>)}
              </div>
            </Section>
          )}
          <Section title="File">
            <dl className="insp-info">
              {words !== null && <><dt>Words</dt><dd>{words.toLocaleString()} · {Math.max(1, Math.round(words / 230))} min read</dd></>}
              {meta !== undefined && <><dt>Changed</dt><dd>{ago(meta.mtime)}</dd><dt>Created</dt><dd>{new Date(meta.created).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}</dd><dt>Size</dt><dd>{formatSize(meta.size)}</dd></>}
              <dt>Folder</dt><dd>{dirName(path) === '' ? 'Vault' : dirName(path)}</dd>
              <dt>Name</dt><dd>{baseName(path)}</dd>
            </dl>
          </Section>
        </div>
      )}
    </aside>
  )
}
