import { diffLines, diffWordsWithSpace } from 'diff'
import { History, RotateCcw, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import type { NoteVersion } from '@shared/types'
import { baseName } from '../lib/files'
import { loadDoc, reportError, saveNow, setContent, toast, useStore } from '../store'
import { ago } from './Inspector'

const when = (at: number): string => new Date(at).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

const Diff = ({ before, after }: { before: string; after: string }): React.JSX.Element => {
  const parts = useMemo(() => diffLines(before, after), [before, after])
  if (before === after) return <div className="empty-pane">This version is the same as the note now.</div>
  return (
    <div className="diff" dir="auto">
      {parts.map((part, i) => {
        const next = parts[i + 1]
        const previous = parts[i - 1]
        // A line that was changed, not added or removed, shows which words are different.
        if (part.removed && next?.added === true && part.value.length + next.value.length < 6000)
          return diffWordsWithSpace(part.value, next.value).map((w, j) => (w.added ? <ins key={`${i}-${j}`}>{w.value}</ins> : w.removed ? <del key={`${i}-${j}`}>{w.value}</del> : <span key={`${i}-${j}`}>{w.value}</span>))
        if (part.added && previous?.removed === true && part.value.length + previous.value.length < 6000) return null
        if (part.added) return <ins key={i}>{part.value}</ins>
        if (part.removed) return <del key={i}>{part.value}</del>
        const lines = part.value.split('\n')
        if (lines.length <= 9) return <span key={i}>{part.value}</span>
        return <span key={i}>{i > 0 && `${lines.slice(0, 3).join('\n')}\n`}<i className="diff-gap">{lines.length - 7} lines unchanged</i>{i < parts.length - 1 && `\n${lines.slice(-4).join('\n')}`}</span>
      })}
    </div>
  )
}

export const HistoryModal = (): React.JSX.Element | null => {
  const path = useStore((s) => s.versionsOf)
  const doc = useStore((s) => (s.versionsOf === null ? undefined : s.docs[s.versionsOf]))
  const [versions, setVersions] = useState<NoteVersion[] | null>(null)
  const [at, setAt] = useState<number | null>(null)
  const [text, setText] = useState<string | null>(null)

  useEffect(() => {
    setVersions(null)
    setAt(null)
    setText(null)
    if (path === null) return
    if (useStore.getState().docs[path] === undefined) void loadDoc(path).catch(reportError)
    window.sandox.vault.versions(path).then((list) => {
      setVersions(list)
      setAt(list[0]?.at ?? null)
    }, reportError)
  }, [path])
  useEffect(() => {
    if (path === null || at === null) return
    let alive = true
    window.sandox.vault.readVersion(path, at).then((t) => alive && setText(t), reportError)
    return () => {
      alive = false
    }
  }, [path, at])

  if (path === null) return null
  const close = (): void => useStore.setState({ versionsOf: null })
  const restore = async (): Promise<void> => {
    if (text === null) return
    setContent(path, text)
    // The text being replaced is kept as a version of its own, so going back can itself be undone.
    if (await saveNow(path, true)) toast('Restored. The version you replaced is in the history too.', 'success')
    close()
  }
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal history" tabIndex={-1} ref={(el) => el?.focus()} onKeyDown={(e) => e.key === 'Escape' && close()}>
        <div className="history-head">
          <History size={16} />
          <strong>{baseName(path)}</strong>
          <span className="muted small">green is in the note now, red was in the old version</span>
          <div className="spacer" />
          <button className="btn small" disabled={text === null || doc === undefined || text === doc.content} onClick={() => void restore()}><RotateCcw size={13} /> Restore this version</button>
          <button className="icon-btn" title="Close" onClick={close}><X size={15} /></button>
        </div>
        <div className="history-body">
          <div className="history-list">
            {versions?.map((v) => (
              <button key={v.at} className={v.at === at ? 'on' : ''} onClick={() => setAt(v.at)}>
                <span>{when(v.at)}</span>
                <em>{ago(v.at)}</em>
              </button>
            ))}
            {versions?.length === 0 && <p className="muted pad small">No earlier versions yet. Sandox keeps one from before you start editing, then one every few minutes while you write.</p>}
          </div>
          <div className="history-diff">{text !== null && doc !== undefined && <Diff before={text} after={doc.content} />}</div>
        </div>
      </div>
    </div>
  )
}
