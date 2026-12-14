import { create } from 'zustand'
import { toast, useStore } from '../store'
import { baseName, dirName, kindOf, stem, vaultUrl } from './files'

interface PlayerState {
  path: string | null
  playing: boolean
  time: number
  duration: number
  rate: number
  volume: number
  repeat: boolean
  queue: string[]
  video: string | null
  seek: { path: string; time: number; n: number } | null
}

export const usePlayer = create<PlayerState>()(() => ({ path: null, playing: false, time: 0, duration: 0, rate: 1, volume: 1, repeat: false, queue: [], video: null, seek: null }))

const set = usePlayer.setState
const get = usePlayer.getState
const audio = new Audio()
audio.preload = 'metadata'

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
  if (value > 0) all[positionKey(path)] = Math.round(value * 10) / 10
  else delete all[positionKey(path)]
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
    savePosition(path, audio.currentTime)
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

export const playAudio = async (path: string, at?: number): Promise<void> => {
  const current = get()
  if (current.path !== null && current.path !== path) savePosition(current.path, audio.currentTime)
  if (current.path !== path) {
    audio.src = vaultUrl(path)
    audio.playbackRate = current.rate
    audio.volume = current.volume
    set({ path, time: 0, duration: 0, queue: siblings(path) })
    const resume = at ?? savedPosition(path)
    if (resume > 0) audio.currentTime = resume
    if ('mediaSession' in navigator) navigator.mediaSession.metadata = new MediaMetadata({ title: stem(path), album: dirName(path) })
  } else if (at !== undefined) audio.currentTime = at
  try {
    await audio.play()
  } catch {
    set({ playing: false })
  }
}

export const toggleAudio = (): void => {
  if (get().path === null) return
  if (audio.paused) void audio.play().catch(() => undefined)
  else audio.pause()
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
  const i = queue.indexOf(path) + direction
  const next = queue[wrap ? (i + queue.length) % queue.length : i]
  if (next !== undefined) void playAudio(next, 0)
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

export const pauseAudio = (): void => audio.pause()

export const stopAudio = (): void => {
  const { path } = get()
  if (path !== null) savePosition(path, audio.currentTime)
  audio.pause()
  audio.removeAttribute('src')
  audio.load()
  set({ path: null, playing: false, time: 0, duration: 0, queue: [] })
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
const MAX_WAVEFORM_BYTES = 60 * 1024 * 1024

export const waveform = (path: string, buckets = 480): Promise<number[]> => {
  const key = positionKey(path)
  const cached = peaksCache.get(key)
  if (cached !== undefined) return cached
  const size = useStore.getState().meta[path]?.size ?? 0
  const job = (async (): Promise<number[]> => {
    if (size > MAX_WAVEFORM_BYTES) return []
    const bytes = await window.sandox.vault.readBinary(path)
    const data = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
    const ctx = new AudioContext()
    try {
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
    } finally {
      void ctx.close()
    }
  })().catch(() => [])
  peaksCache.set(key, job)
  return job
}
