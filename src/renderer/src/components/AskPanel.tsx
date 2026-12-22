import { ArrowUp, Eraser, FileText, NotebookPen, Sparkles, Square, Vault, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { asNote, askVault, checkBrain, clearAsk, placeOf, stopAsking, targetOf, useAsk, type Turn } from '../lib/ask'
import { followElement } from '../lib/embeds'
import { baseName, isViewTab, kindOf, stem, transcriptFor } from '../lib/files'
import { openTarget } from '../lib/links'
import { renderMarkdown } from '../lib/markdown'
import { addToNote } from '../lib/quote'
import { setUi, useStore } from '../store'
import { FileIcon } from './Sidebar'

const quoted = (text: string): string => text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c)

const Answer = ({ turn }: { turn: Turn }): React.JSX.Element => {
  const files = useStore((s) => s.files)
  const html = useMemo(() => {
    const cited = turn.answer.replace(/\[(\d+(?:\s*,\s*\d+)*)\]/g, (all, numbers: string) => {
      const links = numbers.split(',').map((n) => {
        const source = turn.sources[Number(n) - 1]
        return source === undefined ? '' : `<a class="cite" data-target="${quoted(targetOf(source))}" title="${quoted(placeOf(source))}">${Number(n)}</a>`
      })
      return links.join('') || all
    })
    return renderMarkdown(cited, { path: '', files, revs: {} })
  }, [turn.answer, turn.sources, files])
  const onClick = (e: MouseEvent<HTMLDivElement>): void => {
    const link = (e.target as HTMLElement).closest('a')
    if (link === null) return
    e.preventDefault()
    followElement(link, '', e.metaKey || e.ctrlKey)
  }
  return <div className="prose ask-answer" onClick={onClick} dangerouslySetInnerHTML={{ __html: html }} />
}

const TurnView = ({ turn, answers }: { turn: Turn; answers: boolean }): React.JSX.Element => {
  const [all, setAll] = useState(false)
  const shown = all ? turn.sources : turn.sources.slice(0, turn.answer === '' ? 6 : 3)
  return (
    <div className="ask-turn">
      <div className="ask-question" dir="auto">{turn.question}</div>
      {turn.answer !== '' && <Answer turn={turn} />}
      {turn.busy && turn.answer === '' && <div className="ask-thinking"><i /><i /><i /><span>{turn.sources.length === 0 ? 'Looking through your files' : answers ? `Reading ${turn.sources.length} passages` : ''}</span></div>}
      {turn.error !== null && <div className="ask-note">{turn.error}</div>}
      {!turn.busy && turn.sources.length === 0 && turn.error === null && <div className="ask-note">Nothing in {turn.only === null ? 'your vault' : 'this file'} matches. Try other words.</div>}
      {turn.sources.length > 0 && (
        <div className="ask-sources">
          {shown.map((s, i) => (
            <button key={`${s.path}${i}`} className="ask-source" title={s.path} data-target={targetOf(s)} onClick={(e) => void openTarget(targetOf(s), '', e.metaKey || e.ctrlKey)}>
              <span className="ask-n">{i + 1}</span>
              <span className="ask-source-text">
                <strong><FileIcon path={s.path} size={12} /> {placeOf(s)}</strong>
                <em dir="auto">{s.text.replace(/[#*_>`]|\[\[|\]\]/g, '').replace(/\s+/g, ' ').slice(0, 150)}</em>
              </span>
            </button>
          ))}
          {turn.sources.length > shown.length && <button className="ask-more" onClick={() => setAll(true)}>{turn.sources.length - shown.length} more</button>}
        </div>
      )}
      {!turn.busy && turn.answer !== '' && (
        <div className="ask-actions">
          <button className="chip" onClick={() => void addToNote(asNote(turn))}><NotebookPen size={12} /> Add to note</button>
          {turn.coverage !== null && turn.coverage.used < turn.coverage.total && <span className="muted small">Based on {turn.coverage.used} of {turn.coverage.total} parts of the file</span>}
        </div>
      )}
      {turn.busy && turn.answer !== '' && <button className="chip" onClick={() => stopAsking(turn.id)}><Square size={10} fill="currentColor" /> Stop</button>}
    </div>
  )
}

export const AskPanel = (): React.JSX.Element | null => {
  const open = useStore((s) => s.ask)
  const active = useStore((s) => s.active)
  const files = useStore((s) => s.files)
  const { turns, status } = useAsk()
  const [text, setText] = useState('')
  const [here, setHere] = useState(false)
  const input = useRef<HTMLTextAreaElement>(null)
  const list = useRef<HTMLDivElement>(null)

  const file = active === null || isViewTab(active) ? null : active
  const readable = file !== null && (['markdown', 'pdf', 'text', 'tex'].includes(kindOf(file)) || transcriptFor(file, files) !== null) ? file : null
  const only = here ? readable : null
  const name = readable === null ? '' : kindOf(readable) === 'markdown' ? stem(readable) : baseName(readable)

  useEffect(() => {
    if (!open) return
    void checkBrain()
    input.current?.focus()
  }, [open])
  const last = turns[turns.length - 1]
  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight })
  }, [turns.length, last?.answer, last?.sources])

  if (!open) return null
  const send = (question: string, scope: string | null): void => {
    setText('')
    void askVault(question, scope)
  }
  return (
    <aside className="inspector ask">
      <div className="insp-head">
        <Sparkles size={14} className="ask-spark" />
        <span>Ask</span>
        {turns.length > 0 && <button className="icon-btn" title="Start over" onClick={clearAsk}><Eraser size={14} /></button>}
        <button className="icon-btn" title="Close" onClick={() => setUi({ ask: false })}><X size={14} /></button>
      </div>
      <div className="ask-list" ref={list}>
        {turns.length === 0 && (
          <div className="ask-hello">
            <div className="ask-orb" />
            <h3>Ask your vault</h3>
            <p className="muted">
              {status?.available === false
                ? `${status.reason ?? ''} You still get the passages that match your question.`
                : 'Answers come from your own notes, PDFs and transcripts, with a link to each source. The model runs on this Mac, so nothing is sent anywhere.'}
            </p>
            {readable !== null && status?.available === true && (
              <div className="ask-ideas">
                <button onClick={() => send('Summarize this in a few points', readable)}>Summarise “{name}”</button>
                <button onClick={() => send('What should I do or decide next, according to this?', readable)}>What are the next steps in it?</button>
              </div>
            )}
          </div>
        )}
        {turns.map((t) => <TurnView key={t.id} turn={t} answers={status?.available === true} />)}
      </div>
      <div className="ask-box">
        <textarea
          ref={input}
          dir="auto"
          rows={2}
          placeholder={only === null ? 'Ask about anything in your vault…' : `Ask about ${name}…`}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              send(text, only)
            } else if (e.key === 'Escape') setUi({ ask: false })
          }}
        />
        <div className="ask-row">
          <button className={`chip ${only === null ? 'on' : ''}`} onClick={() => setHere(false)}><Vault size={12} /> Vault</button>
          {readable !== null && <button className={`chip ${only !== null ? 'on' : ''}`} title={readable} onClick={() => setHere(true)}><FileText size={12} /> This file</button>}
          <div className="spacer" />
          <button className="ask-send" title="Ask (↵)" disabled={text.trim() === ''} onClick={() => send(text, only)}><ArrowUp size={15} /></button>
        </div>
      </div>
    </aside>
  )
}
