import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, rename, rm, stat, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { NoteVersion } from '@shared/types'

const GAP = 5 * 60_000
const KEEP = 80
const MAX_BYTES = 2 * 1024 * 1024

// Earlier versions of each text file, kept as plain files under .sandox/history so any of them can be brought back.
export class History {
  private last = new Map<string, number>()

  constructor(private readonly root: string) {}

  private dir(rel: string): string {
    return join(this.root, '.sandox', 'history', createHash('sha1').update(rel).digest('hex').slice(0, 20))
  }

  private async stamps(rel: string): Promise<number[]> {
    const names = await readdir(this.dir(rel)).catch(() => [])
    return names.map((n) => /^(\d+)\.txt$/.exec(n)?.[1]).filter((n): n is string => n !== undefined).map(Number).sort((a, b) => b - a)
  }

  async list(rel: string): Promise<NoteVersion[]> {
    return Promise.all((await this.stamps(rel)).map(async (at) => ({ at, size: (await stat(join(this.dir(rel), `${at}.txt`))).size })))
  }

  read(rel: string, at: number): Promise<string> {
    if (!Number.isSafeInteger(at)) throw new Error('No such version')
    return readFile(join(this.dir(rel), `${at}.txt`), 'utf8')
  }

  // Called with what is on disk just before it is replaced. A version is kept at most every few minutes unless it is forced.
  async keep(rel: string, content: string, force = false): Promise<void> {
    if (content === '' || content.length > MAX_BYTES || rel.startsWith('.')) return
    const stamps = await this.stamps(rel)
    const latest = this.last.get(rel) ?? stamps[0]
    if (!force && latest !== undefined && Date.now() - latest < GAP) return
    if (stamps[0] !== undefined && (await this.read(rel, stamps[0]).catch(() => null)) === content) return
    const dir = this.dir(rel)
    await mkdir(dir, { recursive: true })
    let at = Date.now()
    while (stamps.includes(at)) at++
    await writeFile(join(dir, `${at}.txt`), content, 'utf8')
    await writeFile(join(dir, 'path.txt'), rel, 'utf8')
    this.last.set(rel, at)
    await Promise.all(stamps.slice(KEEP - 1).map((old) => unlink(join(dir, `${old}.txt`)).catch(() => undefined)))
  }

  // Lets the versions of a file follow it when it is renamed.
  async move(from: string, to: string): Promise<void> {
    const source = this.dir(from)
    const target = this.dir(to)
    const names = await readdir(source).catch(() => [])
    if (names.length === 0 || source === target) return
    await mkdir(dirname(target), { recursive: true })
    await mkdir(target, { recursive: true })
    for (const name of names) await rename(join(source, name), join(target, name)).catch(() => undefined)
    await writeFile(join(target, 'path.txt'), to, 'utf8')
    await rm(source, { recursive: true, force: true })
    this.last.delete(from)
  }
}
