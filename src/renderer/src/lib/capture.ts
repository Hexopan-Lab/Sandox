import { editText, ensureDoc, saveNow } from '../store'

export const INBOX = 'Inbox.md'

const pad = (n: number): string => String(n).padStart(2, '0')

const stamp = (): string => {
  const d = new Date()
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

// Everything captured lands in one note, newest at the bottom, so nothing is split up by day.
export const captureToInbox = async (text: string, todo: boolean): Promise<void> => {
  await ensureDoc(INBOX, () => '# Inbox\n\n')
  const entry = text
    .trim()
    .split('\n')
    .map((l, i) => (i === 0 ? `- ${todo ? '[ ] ' : ''}${stamp()} ${l}` : `  ${l}`))
    .join('\n')
  await editText(INBOX, (src) => {
    const body = src.replace(/\n*$/, '')
    const inList = /^(- |  )/.test(body.split('\n').pop() ?? '')
    return `${body}${inList ? '\n' : '\n\n'}${entry}\n`
  })
  if (!(await saveNow(INBOX))) throw new Error('Your Inbox could not be saved yet. The text is kept in the open note.')
}
