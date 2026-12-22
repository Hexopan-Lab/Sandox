import { create } from 'zustand'
import { openFile, toast, useStore } from '../store'
import { baseName, dirName, isMedia, kindOf, stem, vaultUrl } from './files'
import { readTags } from './tags'

export interface VideoSlot {
  key: string
  path: string
  el: HTMLElement
}

interface PlayerState {
  path: string | null
  playing: boolean
  time: number
  duration: number
  rate: number
  volume: number
  repeat: boolean
  shuffle: boolean
  queue: string[]
  // Where videos are shown right now, and the one that keeps playing in the corner after its tab was left.
  slots: VideoSlot[]
  mini: string | null
  chain: boolean
  video: string | null
  seek: { path: string; time: number; n: number } | null
}

export const usePlayer = create<PlayerState>()(() => ({ path: null, playing: false, time: 0, duration: 0, rate: 1, volume: 1, repeat: false, shuffle: false, queue: [], slots: [], mini: null, chain: false, video: null, seek: null }))

const set = usePlayer.setState
const get = usePlayer.getState
const audio = new Audio()
audio.preload = 'metadata'
// NOTE: without this the visualiser would be given silence, because vault files count as another origin
audio.crossOrigin = 'anonymous'

const POSITIONS = 'sandox.positions'

const positionKey = (path: string): string => `${useStore.getState().vault?.root ?? ''}|${path}`

const readPositions = (): Record<string, number> => {
  try {
    return JSON.parse(localStorage.getItem(POSITIONS) ?? '{}') as Record<string, number>
  } catch {
    return {}
  }
}

export const savedPosition = (path: string): number => readPositions()[positionKey(path)] ?? 0

export const savePosition = (path: string, value: number): void => {
  const all = readPositions()
  // NOTE: deleting first moves the entry to the end, which keeps the list ordered by when each file was last used
  delete all[positionKey(path)]
  if (value > 0) all[positionKey(path)] = Math.round(value * 10) / 10
  const entries = Object.entries(all)
  try {
    localStorage.setItem(POSITIONS, JSON.stringify(Object.fromEntries(entries.slice(Math.max(0, entries.length - 500)))))
  } catch {
    return
  }
}

const siblings = (path: string): string[] =>
  useStore
    .getState()
    .files.filter((f) => dirName(f) === dirName(path) && kindOf(f) === 'audio')
    .sort((a, b) => baseName(a).localeCompare(baseName(b), undefined, { numeric: true, sensitivity: 'base' }))

let lastSaved = 0

audio.addEventListener('timeupdate', () => {
  set({ time: audio.currentTime })
  const { path } = get()
  if (path !== null && Math.abs(audio.currentTime - lastSaved) > 5) {
    lastSaved = audio.currentTime
    savePosition(path, placeNow())
  }
})
audio.addEventListener('durationchange', () => set({ duration: Number.isFinite(audio.duration) ? audio.duration : 0 }))
audio.addEventListener('play', () => set({ playing: true }))
audio.addEventListener('pause', () => set({ playing: false }))
audio.addEventListener('ended', () => {
  const { path, repeat } = get()
  if (path === null) return
  savePosition(path, 0)
  if (repeat) void playAudio(path, 0)
  else step(1, false)
})
audio.addEventListener('error', () => {
  const { path } = get()
  if (path !== null) toast(`Could not play ${baseName(path)}`, 'error')
  set({ playing: false })
})

// Where to carry on next time. A track that was heard to the end starts over.
const placeNow = (): number => (audio.ended || (audio.duration > 0 && audio.currentTime > audio.duration - 3) ? 0 : audio.currentTime)

export const playAudio = async (path: string, at?: number): Promise<void> => {
  const current = get()
  videoEl?.pause()
  void context?.resume()
  if (current.path !== null && current.path !== path) savePosition(current.path, placeNow())
  if (current.path !== path) {
    audio.src = vaultUrl(path)
    audio.playbackRate = current.rate
    audio.volume = current.volume
    set({ path, time: 0, duration: 0, mini: null, ...(current.shuffle && current.queue.includes(path) ? {} : { queue: siblings(path), shuffle: false }) })
    const resume = at ?? savedPosition(path)
    if (resume > 0) audio.currentTime = resume
    void readTags(path).then((tags) => {
      if (get().path !== path || !('mediaSession' in navigator)) return
      navigator.mediaSession.metadata = new MediaMetadata({ title: tags.title ?? stem(path), artist: tags.artist ?? '', album: tags.album ?? dirName(path) })
    })
  } else if (at !== undefined) audio.currentTime = at
  try {
    await audio.play()
  } catch {
    set({ playing: false })
  }
}

export const toggleAudio = (): void => {
  if (get().path === null) return
  if (audio.paused) {
    videoEl?.pause()
    void context?.resume()
    void audio.play().catch(() => undefined)
  } else audio.pause()
}

export const seekAudio = (time: number): void => {
  if (get().path === null) return
  audio.currentTime = Math.max(0, Math.min(time, audio.duration || time))
  set({ time: audio.currentTime })
}

export const nudgeAudio = (delta: number): void => seekAudio(audio.currentTime + delta)

const step = (direction: 1 | -1, wrap: boolean): void => {
  const { path, queue } = get()
  if (path === null || queue.length === 0) return
  const files = useStore.getState().files
  // NOTE: a track may have been deleted since the queue was made, so the ones that are gone are stepped over
  for (let hop = 1; hop <= queue.length; hop++) {
    const i = queue.indexOf(path) + direction * hop
    const next = queue[wrap ? ((i % queue.length) + queue.length) % queue.length : i]
    if (next === undefined) return
    if (!files.includes(next)) continue
    void playAudio(next, 0)
    return
  }
}

export const nextTrack = (): void => step(1, true)

export const previousTrack = (): void => {
  if (audio.currentTime > 4) seekAudio(0)
  else step(-1, true)
}

export const setRate = (rate: number): void => {
  audio.playbackRate = rate
  set({ rate })
}

export const setVolume = (volume: number): void => {
  audio.volume = volume
  set({ volume })
}

export const toggleRepeat = (): void => set({ repeat: !get().repeat })

// Shuffling keeps the current track playing and puts the rest of the folder in random order behind it.
export const toggleShuffle = (): void => {
  const { path, shuffle } = get()
  if (path === null) return
  const all = siblings(path)
  if (shuffle) {
    set({ shuffle: false, queue: all })
    return
  }
  const rest = all.filter((t) => t !== path)
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[rest[i], rest[j]] = [rest[j] as string, rest[i] as string]
  }
  set({ shuffle: true, queue: [path, ...rest] })
}

let context: AudioContext | null = null
let analyser: AnalyserNode | null = null

// Taps the sound for the visualiser. Once made it stays, because an audio element can be tapped only once.
export const spectrum = (): AnalyserNode => {
  if (analyser !== null) return analyser
  context = new AudioContext()
  analyser = context.createAnalyser()
  analyser.fftSize = 512
  analyser.smoothingTimeConstant = 0.82
  context.createMediaElementSource(audio).connect(analyser)
  analyser.connect(context.destination)
  void context.resume()
  return analyser
}

export const pauseAudio = (): void => audio.pause()

export const stopAudio = (): void => {
  const { path } = get()
  if (path !== null) savePosition(path, placeNow())
  audio.pause()
  audio.removeAttribute('src')
  audio.load()
  set({ path: null, playing: false, time: 0, duration: 0, queue: [], shuffle: false })
}

let videoEl: HTMLVideoElement | null = null
let seekId = 0

export const registerVideo = (path: string, el: HTMLVideoElement): (() => void) => {
  videoEl = el
  set({ video: path })
  return () => {
    if (videoEl !== el) return
    videoEl = null
    set({ video: null })
  }
}

// A pane that wants to show a video announces its place. When it goes away while the video is playing, the video moves to the corner instead of stopping.
export const claimSlot = (slot: VideoSlot): (() => void) => {
  set((s) => ({ slots: [...s.slots.filter((o) => o.key !== slot.key), slot], mini: s.mini === slot.path ? null : s.mini }))
  return () => {
    const playing = get().video === slot.path && videoEl !== null && !videoEl.paused && !videoEl.ended
    set((s) => {
      const slots = s.slots.filter((o) => o !== slot)
      return { slots, mini: playing && !slots.some((o) => o.path === slot.path) ? slot.path : s.mini }
    })
  }
}

export const closeMini = (): void => set({ mini: null })

export const stopMedia = (): void => {
  stopAudio()
  set({ mini: null, slots: [], video: null })
}

// With “play next” on, the end of one video starts the next one in the same folder.
export const videoEnded = (path: string): void => {
  const { chain, mini, slots } = get()
  if (!chain) return
  const all = useStore
    .getState()
    .files.filter((f) => dirName(f) === dirName(path) && kindOf(f) === 'video')
    .sort((a, b) => baseName(a).localeCompare(baseName(b), undefined, { numeric: true, sensitivity: 'base' }))
  const next = all[all.indexOf(path) + 1]
  if (next === undefined) return
  requestSeek(next, 0)
  if (mini === path) set({ mini: next })
  else void openFile(next, { side: slots.some((s) => s.path === path && s.key === 'side') })
}

export interface Unfinished {
  path: string
  time: number
}

// Films, lectures and episodes that were left part of the way through, most recent first.
export const unfinished = (): Unfinished[] => {
  const root = `${useStore.getState().vault?.root ?? ''}|`
  const { files } = useStore.getState()
  return Object.entries(readPositions())
    .filter(([key, time]) => key.startsWith(root) && time > 20)
    .map(([key, time]) => ({ path: key.slice(root.length), time }))
    .filter(({ path }) => isMedia(kindOf(path)) && files.includes(path))
    .reverse()
}

export const requestSeek = (path: string, time: number): void => set({ seek: { path, time, n: ++seekId } })

export const currentMedia = (): { path: string; time: number } | null => {
  const { video, path } = get()
  if (video !== null && videoEl !== null) return { path: video, time: videoEl.currentTime }
  return path === null ? null : { path, time: audio.currentTime }
}

export const toggleMedia = (): void => {
  if (videoEl !== null) {
    if (videoEl.paused) void videoEl.play().catch(() => undefined)
    else videoEl.pause()
  } else toggleAudio()
}

if ('mediaSession' in navigator) {
  navigator.mediaSession.setActionHandler('play', toggleMedia)
  navigator.mediaSession.setActionHandler('pause', toggleMedia)
  navigator.mediaSession.setActionHandler('nexttrack', nextTrack)
  navigator.mediaSession.setActionHandler('previoustrack', previousTrack)
}

const peaksCache = new Map<string, Promise<number[]>>()
// NOTE: decoding needs the whole track in memory uncompressed, about ten times its size on disk, so long recordings get a plain bar instead
const MAX_WAVEFORM_BYTES = 24 * 1024 * 1024

export const waveform = (path: string, buckets = 480): Promise<number[]> => {
  const key = positionKey(path)
  const cached = peaksCache.get(key)
  if (cached !== undefined) return cached
  const size = useStore.getState().meta[path]?.size ?? 0
  const job = (async (): Promise<number[]> => {
    if (size > MAX_WAVEFORM_BYTES) return []
    const bytes = await window.sandox.vault.readBinary(path)
    const data = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
    const ctx = new OfflineAudioContext(1, 1, 16_000)
    const buffer = await ctx.decodeAudioData(data)
    const channel = buffer.getChannelData(0)
    const span = Math.max(1, Math.floor(channel.length / buckets))
    const stride = Math.max(1, Math.floor(span / 200))
    const peaks = Array.from({ length: buckets }, (_v, i) => {
      let max = 0
      for (let j = i * span; j < Math.min(channel.length, (i + 1) * span); j += stride) max = Math.max(max, Math.abs(channel[j] ?? 0))
      return max
    })
    const top = Math.max(...peaks, 0.01)
    return peaks.map((p) => p / top)
  })().catch(() => [])
  peaksCache.set(key, job)
  return job
}
