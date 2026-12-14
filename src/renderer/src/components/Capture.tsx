import { NotebookPen, Send } from 'lucide-react'
import { useState } from 'react'
import { captureToInbox } from '../lib/capture'
import { reportError, toast, useStore } from '../store'

export const QuickCapture = (): React.JSX.Element | null => {
  const open = useStore((s) => s.capture)
  const [text, setText] = useState('')
  const [saving, setSaving] = useState(false)
  const [task, setTask] = useState(false)
  if (!open) return null
  const close = (): void => {
    useStore.setState({ capture: false })
    setText('')
  }
  const save = async (): Promise<void> => {
    if (text.trim() === '' || saving) return
    setSaving(true)
    try {
      const marked = /^\s*(?:[-*]\s*)?\[ ?\]\s*/.exec(text)
      const todo = task || marked !== null
      await captureToInbox(marked === null ? text : text.slice(marked[0].length), todo)
      toast(todo ? 'Added to Inbox as a task' : 'Saved to Inbox', 'success')
      close()
    } catch (err) {
      reportError(err)
    } finally {
      setSaving(false)
    }
  }
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal capture">
        <div className="capture-head">
          <NotebookPen size={15} />
          <span>Quick capture</span>
          <span className="muted small">→ Inbox</span>
        </div>
        <textarea
          autoFocus
          placeholder="A thought, a link, something to do… It is saved to your Inbox note with the date and time."
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') close()
            if (e.key === 'Tab') {
              e.preventDefault()
              setTask(!task)
            }
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              void save()
            }
          }}
        />
        <div className="capture-foot">
          <button className={`chip ${task ? 'on' : ''}`} onClick={() => setTask(!task)}>{task ? 'Task' : 'Note'} <span>tab</span></button>
          <span className="muted small"><kbd>↵</kbd> save · <kbd>⇧↵</kbd> new line</span>
          <div className="spacer" />
          <button className="btn small" onClick={() => void save()} disabled={text.trim() === '' || saving}><Send size={13} /> {saving ? 'Saving…' : 'Capture'}</button>
        </div>
      </div>
    </div>
  )
}
