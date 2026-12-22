import { useStore } from '../store'
import { dirName, kindOf, stem, vaultUrl } from './files'

export interface Tags {
  title: string | null
  artist: string | null
  album: string | null
  cover: string | null
}

const NONE: Tags = { title: null, artist: null, album: null, cover: null }
const MAX_TAG = 12 * 1024 * 1024
const cache = new Map<string, Promise<Tags>>()

const bytesOf = async (path: string, from: number, to: number): Promise<Uint8Array> => new Uint8Array(await (await fetch(vaultUrl(path), { headers: { Range: `bytes=${from}-${to}` } })).arrayBuffer())

const decode = (kind: number, bytes: Uint8Array): string => new TextDecoder(['windows-1252', 'utf-16', 'utf-16be', 'utf-8'][kind] ?? 'utf-8').decode(bytes).split('\x00')[0]?.trim() ?? ''

// Reads the ID3 block at the start of an MP3: title, artist, album and the picture.
const id3 = async (path: string): Promise<Tags> => {
  const head = await bytesOf(path, 0, 9)
  if (String.fromCharCode(...head.slice(0, 3)) !== 'ID3') return NONE
  const loose = (b: Uint8Array, at: number): number => ((b[at] ?? 0) << 21) | ((b[at + 1] ?? 0) << 14) | ((b[at + 2] ?? 0) << 7) | (b[at + 3] ?? 0)
  const exact = (b: Uint8Array, at: number): number => (((b[at] ?? 0) << 24) | ((b[at + 1] ?? 0) << 16) | ((b[at + 2] ?? 0) << 8) | (b[at + 3] ?? 0)) >>> 0
  const version = head[3] ?? 0
  const size = loose(head, 6)
  if (version < 3 || size > MAX_TAG) return NONE
  const data = await bytesOf(path, 10, 10 + size - 1)
  const tags = { ...NONE }
  for (let at = 0; at + 10 < data.length; ) {
    const id = String.fromCharCode(...data.slice(at, at + 4))
    if (!/^[A-Z0-9]{4}$/.test(id)) break
    const length = version === 4 ? loose(data, at + 4) : exact(data, at + 4)
    if (length === 0 || at + 10 + length > data.length) break
    const body = data.slice(at + 10, at + 10 + length)
    at += 10 + length
    const kind = body[0] ?? 0
    if (id === 'TIT2') tags.title = decode(kind, body.slice(1)) || null
    else if (id === 'TPE1') tags.artist = decode(kind, body.slice(1)) || null
    else if (id === 'TALB') tags.album = decode(kind, body.slice(1)) || null
    else if (id === 'APIC' && tags.cover === null) {
      const mimeEnd = body.indexOf(0, 1)
      if (mimeEnd < 0) continue
      const mime = new TextDecoder().decode(body.slice(1, mimeEnd))
      const wide = kind === 1 || kind === 2
      let start = mimeEnd + 2
      while (start < body.length && !(body[start] === 0 && (!wide || body[start + 1] === 0))) start += wide ? 2 : 1
      start += wide ? 2 : 1
      if (/^image\/(jpe?g|png|webp|gif)$/i.test(mime)) tags.cover = URL.createObjectURL(new Blob([body.slice(start)], { type: mime }))
    }
  }
  return tags
}

// A picture next to the music, named the way music programs name it.
const folderCover = (path: string): string | null => {
  const dir = dirName(path)
  const found = useStore.getState().files.find((f) => dirName(f) === dir && kindOf(f) === 'image' && /^(cover|folder|front|album|artwork)$/i.test(stem(f)))
  return found === undefined ? null : vaultUrl(found)
}

export const readTags = (path: string): Promise<Tags> => {
  const key = `${useStore.getState().vault?.root ?? ''}|${path}|${useStore.getState().meta[path]?.mtime ?? 0}`
  const known = cache.get(key)
  if (known !== undefined) return known
  const job = (/\.mp3$/i.test(path) ? id3(path) : Promise.resolve(NONE)).catch(() => NONE).then((tags) => ({ ...tags, cover: tags.cover ?? folderCover(path) }))
  cache.set(key, job)
  return job
}
