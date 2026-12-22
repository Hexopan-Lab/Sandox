import { create } from 'zustand'
import type { AskReply, BrainStatus, Passage } from '@shared/types'
import { reportError } from '../store'
import { kindOf, linkNameFor, baseName, stem } from './files'
import { useStore } from '../store'

export interface Turn {
  id: number
  question: string
  only: string | null
  answer: string
  sources: Passage[]
  coverage: AskReply['coverage']
  error: string | null
  busy: boolean
}

interface AskState {
  turns: Turn[]
  status: BrainStatus | null
}

export const useAsk = create<AskState>()(() => ({ turns: [], status: null }))

let nextId = 0

const patch = (id: number, change: Partial<Turn>): void => useAsk.setState((s) => ({ turns: s.turns.map((t) => (t.id === id ? { ...t, ...change } : t)) }))

window.sandox.brain.onEvent((event) => {
  if (event.type === 'text') patch(event.id, { answer: event.text })
  else if (event.type === 'done') patch(event.id, { busy: false })
  else patch(event.id, { busy: false, error: event.message })
})

export const checkBrain = (): Promise<void> => window.sandox.brain.status().then((status) => useAsk.setState({ status }), reportError)

export const askVault = async (question: string, only: string | null): Promise<void> => {
  const text = question.trim()
  if (text === '') return
  const id = ++nextId
  const history = useAsk.getState().turns.filter((t) => t.answer !== '' && t.error === null && t.only === only).map((t) => ({ question: t.question, answer: t.answer }))
  useAsk.setState((s) => ({ turns: [...s.turns, { id, question: text, only, answer: '', sources: [], coverage: null, error: null, busy: true }] }))
  try {
    const { sources, coverage } = await window.sandox.brain.ask(id, text, only, history)
    patch(id, { sources, coverage, ...(sources.length === 0 ? { busy: false } : {}) })
  } catch (err) {
    patch(id, { busy: false, error: err instanceof Error ? err.message : String(err) })
  }
}

export const stopAsking = (id: number): void => {
  void window.sandox.brain.stop(id)
  patch(id, { busy: false })
}

export const clearAsk = (): void => {
  useAsk.getState().turns.filter((t) => t.busy).forEach((t) => void window.sandox.brain.stop(t.id))
  useAsk.setState({ turns: [] })
}

export const targetOf = (p: Passage): string => `${p.path}${p.locator === null ? '' : `#${p.locator}`}`

export const placeOf = (p: Passage): string => {
  const name = kindOf(p.path) === 'markdown' ? stem(p.path) : baseName(p.path)
  if (p.locator === null) return name
  const page = /^page=(\d+)$/.exec(p.locator)
  if (page !== null) return `${name} · p. ${page[1]}`
  return p.locator.startsWith('t=') ? `${name} · ${p.locator.slice(2)}` : `${name} › ${p.locator}`
}

// The answer as Markdown for a note, with each source number turned into a real link.
export const asNote = (turn: Turn): string => {
  const { files } = useStore.getState()
  const linkOf = (p: Passage): string => `[[${linkNameFor(p.path, files)}${p.locator === null ? '' : `#${p.locator}`}]]`
  const used = turn.sources.filter((_s, i) => new RegExp(`\\[[\\d,\\s]*\\b${i + 1}\\b[\\d,\\s]*\\]`).test(turn.answer))
  return `**${turn.question}**\n\n${turn.answer.replace(/\s*\[\d+(?:\s*,\s*\d+)*\]/g, '')}\n\nFrom: ${(used.length > 0 ? used : turn.sources).map(linkOf).join(', ')}\n`
}
