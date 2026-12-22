import { app } from 'electron'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import type { AskReply, BrainEvent, BrainStatus, Passage } from '@shared/types'

interface Reply {
  id: number
  type: 'status' | 'text' | 'done' | 'error'
  text?: string
  available?: string
  reason?: string
  context?: string
  kind?: string
  message?: string
}

const SYSTEM = `You help someone find things in their own notes and files.
Answer only from the numbered sources. After each statement, name its source in square brackets, like [1] or [2].
If the sources do not answer the question, say that the notes do not cover it. Never invent facts.
Reply in the language of the question. Be brief and clear. Use short paragraphs or a short list.`

const PROBLEMS: Record<string, string> = {
  language: 'The model built into macOS does not understand this language yet. The passages below are what was found.',
  refused: 'The model declined to answer this one. The passages below are what was found.',
  context: 'The passages were too long for the model. Try a more specific question.'
}

let child: ChildProcessWithoutNullStreams | null = null
let nextId = 1_000_000
const waiting = new Map<number, (reply: Reply) => void>()

const helper = (): string => (app.isPackaged ? join(process.resourcesPath, 'brain', 'sandox-brain') : join(app.getAppPath(), 'build', 'brain', 'arm64', 'sandox-brain'))

const start = (): ChildProcessWithoutNullStreams => {
  if (child !== null) return child
  const started = spawn(helper(), [], { stdio: 'pipe' })
  child = started
  const ended = (): void => {
    if (child !== started) return
    child = null
    for (const [id, tell] of [...waiting]) tell({ id, type: 'error', kind: 'failed', message: 'The on-device model stopped unexpectedly.' })
    waiting.clear()
  }
  started.on('error', ended)
  started.on('exit', ended)
  started.stdin.on('error', () => undefined)
  createInterface({ input: started.stdout }).on('line', (line) => {
    try {
      const reply = JSON.parse(line) as Reply
      waiting.get(reply.id)?.(reply)
    } catch {
      return
    }
  })
  return started
}

const send = (message: Record<string, unknown>): void => void start().stdin.write(JSON.stringify(message) + '\n')

const readStatus = (): Promise<Reply | null> => {
  if (process.platform !== 'darwin' || !existsSync(helper())) return Promise.resolve(null)
  return new Promise((resolve) => {
    const id = nextId++
    const finish = (reply: Reply | null): void => {
      waiting.delete(id)
      clearTimeout(timer)
      resolve(reply)
    }
    const timer = setTimeout(() => finish(null), 8000)
    waiting.set(id, finish)
    // NOTE: a helper made for another processor fails right here; Ask then shows passages instead of an answer
    try {
      send({ id, op: 'status' })
    } catch {
      finish(null)
    }
  })
}

export const status = async (): Promise<BrainStatus> => {
  const reply = await readStatus()
  if (reply?.type !== 'status') return { available: false, reason: 'Answers need macOS 26 or later on a Mac with Apple Intelligence. Finding passages works everywhere.' }
  return { available: reply.available === 'yes', reason: reply.reason ?? null }
}

const prompt = (question: string, sources: Passage[], budget: number, history: { question: string; answer: string }[]): string => {
  const each = Math.floor(budget / Math.max(1, sources.length))
  const listed = sources.map((s, i) => `[${i + 1}] ${s.path}${s.locator === null ? '' : ` (${s.locator})`}\n${s.text.slice(0, each)}`).join('\n\n')
  const before = history.map((h) => `Earlier question: ${h.question.slice(0, 200)}\nEarlier answer: ${h.answer.slice(0, 300)}`).join('\n')
  return `Sources:\n\n${listed}\n\n${before === '' ? '' : before + '\n\n'}Question: ${question.slice(0, 1000)}`
}

// Finds the passages first and hands them back at once; the answer then arrives piece by piece through `tell`.
export const ask = async (
  id: number,
  question: string,
  find: (limit: number) => Promise<AskReply>,
  history: { question: string; answer: string }[],
  tell: (event: BrainEvent) => void
): Promise<AskReply> => {
  const state = await readStatus()
  const context = Number(state?.context ?? 4096)
  const budget = Math.max(3000, Math.min(16_000, (context - 1400) * 3))
  const reply = await find(Math.min(12, Math.round(budget / 1000)))
  if (state?.type !== 'status' || state.available !== 'yes' || reply.sources.length === 0) {
    tell({ id, type: 'done' })
    return reply
  }
  const attempt = (size: number): void => {
    waiting.set(id, (answer) => {
      if (answer.type === 'text') {
        tell({ id, type: 'text', text: answer.text ?? '' })
        return
      }
      waiting.delete(id)
      if (answer.type === 'error' && answer.kind === 'context' && size > 1500) attempt(size / 2)
      else if (answer.type === 'error') tell({ id, type: 'error', message: PROBLEMS[answer.kind ?? ''] ?? answer.message ?? 'The on-device model could not answer.' })
      else tell({ id, type: 'done' })
    })
    send({ id, op: 'ask', system: SYSTEM, prompt: prompt(question, reply.sources, size, history.slice(-2)) })
  }
  attempt(budget)
  return reply
}

export const stop = (id: number): void => {
  if (!waiting.delete(id) || child === null) return
  send({ id, op: 'stop' })
}

export const shutdown = (): void => {
  child?.kill()
  child = null
}
