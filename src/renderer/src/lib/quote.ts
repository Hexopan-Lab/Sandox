import { insertAtCursor, isUntouched } from '../components/Editor'
import { editText, reportError, toast, useStore } from '../store'
import { captureToInbox, INBOX } from './capture'
import { kindOf, stem } from './files'

// Adds text to the note that is open next to what is being read: at its cursor, or at the end when no place was chosen. Without an open note it goes to the Inbox.
export const addToNote = async (text: string): Promise<void> => {
  const { active, side } = useStore.getState()
  const note = [active, side].find((p): p is string => p !== null && kindOf(p) === 'markdown')
  try {
    if (note === undefined) {
      await captureToInbox(text.replace(/^> ?/gm, '').trim(), false)
      toast(`Added to ${stem(INBOX)}`, 'success')
    } else if (isUntouched(note) || !insertAtCursor(note, `\n${text}\n`)) {
      await editText(note, (src) => `${src.replace(/\n*$/, '')}\n\n${text}\n`)
      toast(`Added to ${stem(note)}`, 'success')
    }
  } catch (err) {
    reportError(err)
  }
}
