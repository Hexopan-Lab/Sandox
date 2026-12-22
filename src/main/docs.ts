import { createHash } from 'node:crypto'
import { access, constants, mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { dirname, extname } from 'node:path'
import type { DocFile, WriteResult } from '@shared/types'
import type { History } from './history'
import { atomicWrite } from './indexer'

export const digest = (content: string): string => createHash('sha1').update(content).digest('hex')

// Text that is not valid UTF-8 can be shown but not saved: writing it back would replace every character that did not decode.
export const decodeText = (bytes: Uint8Array): { text: string; readOnly: boolean } => {
  try {
    return { text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes), readOnly: false }
  } catch {
    const utf16 = (bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff)
    return { text: new TextDecoder(utf16 ? (bytes[0] === 0xff ? 'utf-16le' : 'utf-16be') : 'windows-1252').decode(bytes), readOnly: true }
  }
}

const isMissing = (err: unknown): boolean => (err as NodeJS.ErrnoException).code === 'ENOENT'

// Reads and writes text files so that no version of a file is ever lost. It knows nothing about Electron, so the rules can be tested on their own.
export class DocStore {
  private queues = new Map<string, Promise<unknown>>()
  private written = new Map<string, string>()

  constructor(private readonly full: (rel: string) => string, private readonly history: History | null = null) {}

  // Work on one file runs one step at a time, so a slow save can never land on top of a newer one.
  private serial<T>(rel: string, job: () => Promise<T>): Promise<T> {
    const run = (this.queues.get(rel) ?? Promise.resolve()).then(job, job)
    const settled = run.catch(() => undefined)
    this.queues.set(rel, settled)
    void settled.then(() => {
      if (this.queues.get(rel) === settled) this.queues.delete(rel)
    })
    return run
  }

  read(rel: string): Promise<DocFile> {
    return this.serial(rel, async () => {
      const { text, readOnly } = decodeText(await readFile(this.full(rel)))
      return { content: text, version: digest(text), readOnly }
    })
  }

  // `base` is the version the edits started from. If the file on disk is no longer that version, it is kept beside the note instead of being overwritten.
  write(rel: string, content: string, base?: string, keep = false): Promise<WriteResult> {
    return this.serial(rel, async () => {
      const full = this.full(rel)
      const bytes = await readFile(full).catch((err: unknown) => {
        if (isMissing(err)) return null
        throw err
      })
      let conflict: string | null = null
      if (bytes !== null) {
        const disk = decodeText(bytes)
        if (disk.readOnly) throw new Error(`${rel} is not UTF-8 text, so Sandox will not overwrite it`)
        if (disk.text === content) return { version: digest(content), conflict: null }
        await access(full, constants.W_OK)
        if (base !== undefined && digest(disk.text) !== base) conflict = await this.setAside(rel, disk.text)
        // NOTE: history is a safety net; failing to write it must not stop the note itself from being saved
        await this.history?.keep(rel, disk.text, keep || conflict !== null).catch((err: Error) => console.error('Version history:', err.message))
      } else await mkdir(dirname(full), { recursive: true })
      const version = digest(content)
      this.written.set(rel, version)
      await atomicWrite(full, content)
      return { version, conflict }
    })
  }

  // Reads, changes and writes a file as one step, so two changes that arrive together are both kept.
  async update(rel: string, change: (current: string) => string): Promise<void> {
    await this.serial(rel, async () => {
      const { text, readOnly } = decodeText(await readFile(this.full(rel)))
      if (readOnly) throw new Error(`${rel} is not UTF-8 text, so Sandox will not overwrite it`)
      const next = change(text)
      if (next === text) return
      await this.history?.keep(rel, text).catch((err: Error) => console.error('Version history:', err.message))
      this.written.set(rel, digest(next))
      await atomicWrite(this.full(rel), next)
    })
  }

  private async setAside(rel: string, content: string): Promise<string> {
    const ext = extname(rel)
    const stemmed = rel.slice(0, rel.length - ext.length)
    for (let i = 1; ; i++) {
      const copy = `${stemmed} (conflicted copy${i === 1 ? '' : ` ${i}`})${ext}`
      if (await this.exclusive(copy, content)) return copy
    }
  }

  private async exclusive(rel: string, content: string): Promise<boolean> {
    const full = this.full(rel)
    await mkdir(dirname(full), { recursive: true })
    try {
      await writeFile(full, content, { encoding: 'utf8', flag: 'wx' })
      this.written.set(rel, digest(content))
      return true
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'EEXIST') return false
      throw err
    }
  }

  // Creates a file only when nothing is there yet. Returns false, and changes nothing, when the path is taken.
  create(rel: string, content: string): Promise<boolean> {
    return this.serial(rel, () => this.exclusive(rel, content))
  }

  // Whether the file on disk is exactly what was last written here, which tells the app's own saves from everyone else's by content rather than by timing.
  async isOwn(rel: string): Promise<boolean> {
    const version = this.written.get(rel)
    if (version === undefined) return false
    await this.queues.get(rel)
    const info = await stat(this.full(rel)).catch(() => null)
    if (info === null || !info.isFile()) return false
    const text = await readFile(this.full(rel), 'utf8').catch(() => null)
    if (text !== null && digest(text) === this.written.get(rel)) return true
    // NOTE: once someone else has changed the file, a later return to this very text is their doing too (git, undo in another editor)
    this.written.delete(rel)
    return false
  }
}
