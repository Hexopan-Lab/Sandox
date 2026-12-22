import {
  AudioLines,
  Captions,
  ExternalLink,
  Maximize,
  Music2,
  Pause,
  PictureInPicture2,
  Play,
  ListVideo,
  Maximize2,
  Repeat,
  RotateCcw,
  RotateCw,
  Shuffle,
  SkipBack,
  SkipForward,
  Stamp,
  Volume2,
  VolumeX,
  X
} from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { isMac, stampTime } from '../lib/commands'
import { baseName, dirName, extOf, formatTime, stem, transcriptFor, vaultUrl } from '../lib/files'
import {
  claimSlot,
  closeMini,
  nextTrack,
  nudgeAudio,
  pauseAudio,
  playAudio,
  previousTrack,
  registerVideo,
  savedPosition,
  savePosition,
  seekAudio,
  setRate,
  setVolume,
  spectrum,
  stopAudio,
  toggleAudio,
  toggleRepeat,
  toggleShuffle,
  usePlayer,
  videoEnded,
  waveform
} from '../lib/player'
import { readTags, type Tags } from '../lib/tags'
import { openFile, openMenu, reportError, useStore } from '../store'
import { formatSize } from './Inspector'

const RATES = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 3]

const rateMenu = (e: { currentTarget: Element }, current: number, pick: (rate: number) => void): void => {
  const r = e.currentTarget.getBoundingClientRect()
  openMenu(r.left - 20, r.top - RATES.length * 30 - 16, RATES.map((rate) => ({ label: `${rate}×`, hint: rate === current ? '✓' : undefined, action: () => pick(rate) })))
}

const Scrubber = ({ value, max, onSeek }: { value: number; max: number; onSeek: (value: number) => void }): React.JSX.Element => {
  const bar = useRef<HTMLDivElement>(null)
  const [hover, setHover] = useState<number | null>(null)
  const at = (e: PointerEvent): number => {
    const r = bar.current?.getBoundingClientRect()
    return r === undefined || max <= 0 ? 0 : Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * max
  }
  return (
    <div
      ref={bar}
      className="scrubber"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId)
        onSeek(at(e))
      }}
      onPointerMove={(e) => {
        setHover(at(e))
        if (e.buttons === 1) onSeek(at(e))
      }}
      onPointerLeave={() => setHover(null)}
    >
      <div className="scrubber-track"><i style={{ width: `${max > 0 ? (value / max) * 100 : 0}%` }} /></div>
      {hover !== null && max > 0 && <span className="scrubber-tip" style={{ left: `${(hover / max) * 100}%` }}>{formatTime(hover)}</span>}
    </div>
  )
}

const toVtt = (text: string): string =>
  /^\s*WEBVTT/.test(text) ? text : `WEBVTT\n\n${text.replace(/\r/g, '').replace(/(\d\d:\d\d:\d\d),(\d{3})/g, '$1.$2')}`

const useSubtitles = (path: string): string | null => {
  const files = useStore((s) => s.files)
  const [url, setUrl] = useState<string | null>(null)
  const source = useMemo(() => transcriptFor(path, files), [files, path])
  useEffect(() => {
    if (source === null) {
      setUrl(null)
      return
    }
    let made: string | null = null
    let alive = true
    window.sandox.vault.readText(source).then((text) => {
      if (!alive) return
      made = URL.createObjectURL(new Blob([toVtt(text)], { type: 'text/vtt' }))
      setUrl(made)
    }, () => undefined)
    return () => {
      alive = false
      if (made !== null) URL.revokeObjectURL(made)
    }
  }, [source])
  return url
}

// Where to carry on next time. A video that was watched to the end starts over.
const placeIn = (el: HTMLVideoElement): number => (el.duration > 0 && el.currentTime > el.duration - 5 ? 0 : el.currentTime)

// The place in a pane where a video belongs. The video itself lives in VideoHost, above the panes, so it is never torn down by switching tabs.
export const VideoSlotView = ({ path, pane }: { path: string; pane: string }): React.JSX.Element => {
  const el = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => (el.current === null ? undefined : claimSlot({ key: pane, path, el: el.current })), [path, pane])
  return <div ref={el} className="video-slot" />
}

const VideoFrame = ({ path, el }: { path: string; el: HTMLElement | null }): React.JSX.Element => {
  const [box, setBox] = useState<DOMRect | null>(null)
  useLayoutEffect(() => {
    if (el === null) return setBox(null)
    const place = (): void => setBox(el.getBoundingClientRect())
    place()
    const ro = new ResizeObserver(place)
    ro.observe(el)
    window.addEventListener('resize', place)
    return () => {
      ro.disconnect()
      window.removeEventListener('resize', place)
    }
  }, [el])
  const docked = el !== null && box !== null
  return (
    <div className={`video-frame ${docked ? '' : 'mini'}`} style={docked ? { left: box.left, top: box.top, width: box.width, height: box.height } : undefined}>
      <VideoView path={path} mini={!docked && el === null} />
    </div>
  )
}

export const VideoHost = (): React.JSX.Element => {
  const slots = usePlayer((s) => s.slots)
  const mini = usePlayer((s) => s.mini)
  const paths = [...new Set([...slots.map((s) => s.path), ...(mini === null ? [] : [mini])])]
  return <>{paths.map((path) => <VideoFrame key={path} path={path} el={slots.find((s) => s.path === path)?.el ?? null} />)}</>
}

const VideoView = ({ path, mini }: { path: string; mini: boolean }): React.JSX.Element => {
  const video = useRef<HTMLVideoElement>(null)
  const wrap = useRef<HTMLDivElement>(null)
  const pending = useRef<number | null>(null)
  const kept = useRef(0)
  const seek = usePlayer((s) => s.seek)
  const subtitles = useSubtitles(path)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [rate, setSpeed] = useState(1)
  const [volume, setLevel] = useState(1)
  const [muted, setMuted] = useState(false)
  const [captions, setCaptions] = useState(true)
  const [idle, setIdle] = useState(false)
  const [failed, setFailed] = useState(false)
  const chain = usePlayer((s) => s.chain)

  useEffect(() => {
    const el = video.current
    if (el === null) return
    setFailed(false)
    const release = registerVideo(path, el)
    return () => {
      savePosition(path, placeIn(el))
      release()
    }
  }, [path])

  useEffect(() => {
    const el = video.current
    if (seek === null || seek.path !== path || el === null) return
    usePlayer.setState({ seek: null })
    if (el.readyState === 0) pending.current = seek.time
    else el.currentTime = seek.time
    pauseAudio()
    void el.play().catch(() => undefined)
  }, [seek, path])

  useEffect(() => {
    if (!playing) {
      setIdle(false)
      return
    }
    let timer = window.setTimeout(() => setIdle(true), 2400)
    const wake = (): void => {
      setIdle(false)
      window.clearTimeout(timer)
      timer = window.setTimeout(() => setIdle(true), 2400)
    }
    const el = wrap.current
    el?.addEventListener('mousemove', wake)
    return () => {
      window.clearTimeout(timer)
      el?.removeEventListener('mousemove', wake)
    }
  }, [playing])

  useEffect(() => {
    const track = video.current?.textTracks[0]
    if (track === undefined) return
    track.mode = captions ? 'showing' : 'hidden'
    // NOTE: cues are lifted a few lines so they are not hidden behind the control bar
    const lift = (): void => {
      for (const cue of track.cues ?? []) if (cue instanceof VTTCue && cue.line === 'auto') cue.line = -4
    }
    lift()
    const el = video.current?.querySelector('track')
    el?.addEventListener('load', lift)
    return () => el?.removeEventListener('load', lift)
  }, [captions, subtitles])

  const el = (): HTMLVideoElement | null => video.current
  const toggle = (): void => {
    const v = el()
    if (v === null) return
    if (v.paused) {
      pauseAudio()
      void v.play().catch(() => undefined)
    } else v.pause()
  }
  const jump = (to: number): void => {
    const v = el()
    if (v !== null) v.currentTime = Math.max(0, Math.min(to, v.duration || to))
  }
  const speed = (next: number): void => {
    const v = el()
    if (v !== null) v.playbackRate = next
    setSpeed(next)
  }
  const loud = (next: number): void => {
    const v = el()
    const level = Math.min(1, Math.max(0, next))
    if (v !== null) {
      v.volume = level
      v.muted = false
    }
    setLevel(level)
    setMuted(false)
  }
  const mute = (): void => {
    const v = el()
    if (v === null) return
    v.muted = !v.muted
    setMuted(v.muted)
  }
  const fullscreen = (): void => {
    if (document.fullscreenElement !== null) void document.exitFullscreen()
    else void wrap.current?.requestFullscreen()
  }
  const pip = (): void => {
    if (document.pictureInPictureElement !== null) void document.exitPictureInPicture()
    else void el()?.requestPictureInPicture().catch(reportError)
  }
  const onKey = (e: KeyboardEvent): void => {
    if (e.metaKey || e.ctrlKey || e.altKey) return
    const v = el()
    if (v === null) return
    const k = e.key.toLowerCase()
    const done = (): void => e.preventDefault()
    if (k === ' ' || k === 'k') done(), toggle()
    else if (k === 'arrowleft') done(), jump(v.currentTime - 5)
    else if (k === 'arrowright') done(), jump(v.currentTime + 5)
    else if (k === 'j') done(), jump(v.currentTime - 10)
    else if (k === 'l') done(), jump(v.currentTime + 10)
    else if (k === 'arrowup') done(), loud(v.volume + 0.1)
    else if (k === 'arrowdown') done(), loud(v.volume - 0.1)
    else if (k === 'm') done(), mute()
    else if (k === 'f') done(), fullscreen()
    else if (k === 'c') done(), setCaptions((c) => !c)
    else if (k === '<' || k === ',') done(), speed(RATES[Math.max(0, RATES.indexOf(rate) - 1)] ?? 1)
    else if (k === '>' || k === '.') done(), speed(RATES[Math.min(RATES.length - 1, RATES.indexOf(rate) + 1)] ?? 1)
    else if (/^[0-9]$/.test(k)) done(), jump((v.duration * Number(k)) / 10)
  }

  if (failed)
    return (
      <div className="empty-pane other-view">
        <h3>{baseName(path)}</h3>
        <p className="muted">This video uses a format Sandox cannot decode (.{extOf(path)}).</p>
        <button className="btn" onClick={() => void window.sandox.vault.openExternal(path).catch(reportError)}><ExternalLink size={14} /> Open in default app</button>
      </div>
    )

  return (
    <div ref={wrap} className={`video-view ${idle ? 'idle' : ''}`} tabIndex={0} onKeyDown={onKey}>
      <video
        ref={video}
        src={vaultUrl(path)}
        preload="metadata"
        onClick={toggle}
        onDoubleClick={fullscreen}
        onPlay={() => setPlaying(true)}
        onPause={(e) => {
          setPlaying(false)
          savePosition(path, placeIn(e.currentTarget))
        }}
        onTimeUpdate={(e) => {
          const now = e.currentTarget.currentTime
          setTime(now)
          // NOTE: written every few seconds, so the place is remembered even when the app is quit with the video still open
          if (Math.abs(now - kept.current) > 5) {
            kept.current = now
            savePosition(path, placeIn(e.currentTarget))
          }
        }}
        onDurationChange={(e) => setDuration(Number.isFinite(e.currentTarget.duration) ? e.currentTarget.duration : 0)}
        onLoadedMetadata={(e) => {
          const start = pending.current ?? savedPosition(path)
          pending.current = null
          if (start > 0) e.currentTarget.currentTime = start
        }}
        onEnded={() => videoEnded(path)}
        onError={() => setFailed(true)}
      >
        {subtitles !== null && <track kind="subtitles" src={subtitles} default />}
      </video>
      {mini && (
        <div className="mini-head">
          <span>{stem(path)}</span>
          <button className="vc-btn" title="Back to the full view" onClick={() => void openFile(path)}><Maximize2 size={14} /></button>
          <button className="vc-btn" title="Close" onClick={closeMini}><X size={15} /></button>
        </div>
      )}
      {!playing && <button className="video-big-play" onClick={toggle}><Play size={30} fill="currentColor" /></button>}
      <div className="video-controls" onClick={(e) => e.stopPropagation()}>
        <Scrubber value={time} max={duration} onSeek={jump} />
        <div className="video-row">
          <button className="vc-btn" title="Play or pause (Space)" onClick={toggle}>{playing ? <Pause size={17} fill="currentColor" /> : <Play size={17} fill="currentColor" />}</button>
          <button className="vc-btn" title="Back 10 s (J)" onClick={() => jump(time - 10)}><RotateCcw size={15} /></button>
          <button className="vc-btn" title="Forward 10 s (L)" onClick={() => jump(time + 10)}><RotateCw size={15} /></button>
          <span className="vc-time">{formatTime(time)} <i>/ {formatTime(duration)}</i></span>
          <div className="spacer" />
          <button className="vc-btn text" title={`Stamp this moment into your note (${isMac ? '⌘⇧T' : 'Ctrl Shift T'})`} onClick={stampTime}><Stamp size={15} /></button>
          <button className="vc-btn text" title="Speed (< and >)" onClick={(e) => rateMenu(e, rate, speed)}>{rate}×</button>
          <button className={`vc-btn wide ${chain ? 'on' : ''}`} title="Play the next video in this folder when this one ends" onClick={() => usePlayer.setState({ chain: !chain })}><ListVideo size={16} /></button>
          {subtitles !== null && <button className={`vc-btn ${captions ? 'on' : ''}`} title="Subtitles (C)" onClick={() => setCaptions(!captions)}><Captions size={16} /></button>}
          <button className="vc-btn" title="Mute (M)" onClick={mute}>{muted || volume === 0 ? <VolumeX size={16} /> : <Volume2 size={16} />}</button>
          <input className="vc-volume" type="range" min={0} max={1} step={0.02} value={muted ? 0 : volume} onChange={(e) => loud(Number(e.target.value))} />
          <button className="vc-btn" title="Picture in picture" onClick={pip}><PictureInPicture2 size={16} /></button>
          <button className="vc-btn" title="Full screen (F)" onClick={fullscreen}><Maximize size={15} /></button>
        </div>
      </div>
    </div>
  )
}

const Waveform = ({ path, value, max, onSeek }: { path: string; value: number; max: number; onSeek: (value: number) => void }): React.JSX.Element => {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [peaks, setPeaks] = useState<number[] | null>(null)
  const theme = useStore((s) => s.settings?.theme)

  useEffect(() => {
    let alive = true
    setPeaks(null)
    void waveform(path).then((p) => alive && setPeaks(p))
    return () => {
      alive = false
    }
  }, [path])

  useEffect(() => {
    const c = canvas.current
    const ctx = c?.getContext('2d') ?? null
    if (c === null || ctx === null || peaks === null || peaks.length === 0) return
    const draw = (): void => {
      const r = c.getBoundingClientRect()
      const ratio = window.devicePixelRatio || 1
      c.width = r.width * ratio
      c.height = r.height * ratio
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
      ctx.clearRect(0, 0, r.width, r.height)
      const style = getComputedStyle(c)
      const played = style.getPropertyValue('--accent').trim()
      const rest = style.getPropertyValue('--faint').trim()
      const bars = Math.max(1, Math.floor(r.width / 3))
      const progress = max > 0 ? value / max : 0
      for (let i = 0; i < bars; i++) {
        const peak = peaks[Math.floor((i / bars) * peaks.length)] ?? 0
        const h = Math.max(2, peak * (r.height - 4))
        ctx.fillStyle = i / bars < progress ? played : rest
        ctx.globalAlpha = i / bars < progress ? 1 : 0.55
        ctx.beginPath()
        ctx.roundRect(i * 3, (r.height - h) / 2, 2, h, 1)
        ctx.fill()
      }
    }
    draw()
    const ro = new ResizeObserver(draw)
    ro.observe(c)
    return () => ro.disconnect()
  }, [peaks, value, max, theme])

  if (peaks !== null && peaks.length === 0) return <Scrubber value={value} max={max} onSeek={onSeek} />
  const at = (e: PointerEvent<HTMLCanvasElement>): number => {
    const r = e.currentTarget.getBoundingClientRect()
    return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * max
  }
  return (
    <canvas
      ref={canvas}
      className={`waveform ${peaks === null ? 'loading' : ''}`}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId)
        onSeek(at(e))
      }}
      onPointerMove={(e) => e.buttons === 1 && onSeek(at(e))}
    />
  )
}

const useTags = (path: string | null): Tags | null => {
  const [tags, setTags] = useState<Tags | null>(null)
  useEffect(() => {
    let alive = true
    setTags(null)
    if (path !== null) void readTags(path).then((t) => alive && setTags(t))
    return () => {
      alive = false
    }
  }, [path])
  return tags
}

const VISUALISER = 'sandox.visualiser'

// Bars around the cover that follow the sound.
const Visualiser = (): React.JSX.Element => {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const c = canvas.current
    const ctx = c?.getContext('2d') ?? null
    if (c === null || ctx === null) return
    const node = spectrum()
    const levels = new Uint8Array(node.frequencyBinCount)
    const ratio = window.devicePixelRatio || 1
    const size = c.clientWidth
    c.width = size * ratio
    c.height = size * ratio
    ctx.scale(ratio, ratio)
    const style = getComputedStyle(c)
    const [from, to] = [style.getPropertyValue('--accent').trim(), style.getPropertyValue('--accent-text').trim()]
    const paint = ctx.createLinearGradient(0, 0, size, size)
    paint.addColorStop(0, from)
    paint.addColorStop(1, to)
    const bars = 96
    let frame = 0
    const draw = (): void => {
      node.getByteFrequencyData(levels)
      ctx.clearRect(0, 0, size, size)
      ctx.strokeStyle = paint
      ctx.lineWidth = 2.6
      ctx.lineCap = 'round'
      const inner = size / 2 - 44
      for (let i = 0; i < bars; i++) {
        // The two halves mirror each other, so the ring has no seam between its lowest and its highest note.
        const half = i < bars / 2 ? i : bars - 1 - i
        const level = (levels[Math.floor(2 + half ** 1.25 * 0.9)] ?? 0) / 255
        const angle = (i / bars) * Math.PI * 2 + Math.PI / 2
        const outer = inner + 3 + level ** 1.6 * 38
        ctx.globalAlpha = 0.3 + level * 0.7
        ctx.beginPath()
        ctx.moveTo(size / 2 + Math.cos(angle) * inner, size / 2 + Math.sin(angle) * inner)
        ctx.lineTo(size / 2 + Math.cos(angle) * outer, size / 2 + Math.sin(angle) * outer)
        ctx.stroke()
      }
      frame = requestAnimationFrame(draw)
    }
    draw()
    return () => cancelAnimationFrame(frame)
  }, [])
  return <canvas ref={canvas} className="visualiser" />
}

export const AudioView = ({ path }: { path: string }): React.JSX.Element => {
  const tags = useTags(path)
  const [visual, setVisual] = useState(() => localStorage.getItem(VISUALISER) !== 'off')
  const player = usePlayer()
  const meta = useStore((s) => s.meta[path])
  const mine = player.path === path
  const time = mine ? player.time : savedPosition(path)
  const duration = mine ? player.duration : 0
  const seek = (to: number): void => {
    if (mine) seekAudio(to)
    else void playAudio(path, to)
  }
  return (
    <div className="audio-view">
      {tags?.cover != null && <div className="audio-glow" style={{ backgroundImage: `url("${tags.cover}")` }} />}
      <div className="audio-card">
        <div className="audio-stage">
          {visual && mine && player.playing && <Visualiser />}
          <div className={`audio-disc ${mine && player.playing ? 'live' : ''}`}>{tags?.cover != null ? <img src={tags.cover} alt="" /> : <Music2 size={44} strokeWidth={1.3} />}</div>
        </div>
        <h2>{tags?.title ?? stem(path)}</h2>
        {(tags?.artist != null || tags?.album != null) && <p className="audio-by">{[tags.artist, tags.album].filter((x) => x !== null).join(' — ')}</p>}
        <p className="muted small">{[dirName(path) === '' ? null : dirName(path), extOf(path).toUpperCase(), meta === undefined ? null : formatSize(meta.size)].filter((x) => x !== null).join(' · ')}</p>
        <Waveform path={path} value={time} max={duration} onSeek={seek} />
        <div className="audio-times"><span>{formatTime(time)}</span><span>{duration > 0 ? formatTime(duration) : '–:––'}</span></div>
        <div className="audio-transport">
          <button className="icon-btn" title="Previous" onClick={previousTrack} disabled={!mine}><SkipBack size={18} fill="currentColor" /></button>
          <button className="icon-btn" title="Back 15 s" onClick={() => nudgeAudio(-15)} disabled={!mine}><RotateCcw size={18} /></button>
          <button className="audio-play" title="Play or pause" onClick={() => (mine ? toggleAudio() : void playAudio(path))}>
            {mine && player.playing ? <Pause size={22} fill="currentColor" /> : <Play size={22} fill="currentColor" />}
          </button>
          <button className="icon-btn" title="Forward 15 s" onClick={() => nudgeAudio(15)} disabled={!mine}><RotateCw size={18} /></button>
          <button className="icon-btn" title="Next" onClick={nextTrack} disabled={!mine}><SkipForward size={18} fill="currentColor" /></button>
        </div>
        <div className="audio-extras">
          <button className="chip" title="Speed" onClick={(e) => rateMenu(e, player.rate, setRate)}>{player.rate}×</button>
          <button className={`chip ${player.shuffle ? 'on' : ''}`} title="Shuffle this folder" onClick={toggleShuffle} disabled={!mine}><Shuffle size={13} /></button>
          <button className={`chip ${player.repeat ? 'on' : ''}`} title="Repeat this track" onClick={toggleRepeat}><Repeat size={13} /></button>
          <button className="chip" title="Stamp this moment into your note" onClick={stampTime} disabled={!mine}><Stamp size={13} /> Stamp</button>
          <button className={`chip ${visual ? 'on' : ''}`} title="Visualiser" onClick={() => {
            localStorage.setItem(VISUALISER, visual ? 'off' : 'on')
            setVisual(!visual)
          }}><AudioLines size={13} /></button>
          <div className="spacer" />
          <Volume2 size={14} className="muted" />
          <input className="vc-volume" type="range" min={0} max={1} step={0.02} value={player.volume} onChange={(e) => setVolume(Number(e.target.value))} />
        </div>
      </div>
      {mine && player.queue.length > 1 && (
        <div className="audio-queue">
          <div className="result-section">In this folder · {player.queue.length}</div>
          {player.queue.map((track, i) => (
            <button key={track} className={`queue-row ${track === player.path ? 'on' : ''}`} onClick={() => void openFile(track).then(() => playAudio(track, track === player.path ? undefined : 0))}>
              <span className="queue-n">{track === player.path && player.playing ? <Play size={10} fill="currentColor" /> : i + 1}</span>
              <span className="queue-name">{stem(track)}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

export const NowPlaying = (): React.JSX.Element | null => {
  const path = usePlayer((s) => s.path)
  const playing = usePlayer((s) => s.playing)
  const time = usePlayer((s) => s.time)
  const duration = usePlayer((s) => s.duration)
  const tags = useTags(path)
  if (path === null) return null
  return (
    <div className="now-playing">
      {tags?.cover != null && <img className="np-cover" src={tags.cover} alt="" onClick={() => void openFile(path)} />}
      <div className="np-bar"><i style={{ width: `${duration > 0 ? (time / duration) * 100 : 0}%` }} /></div>
      <button className="np-play" title="Play or pause" onClick={toggleAudio}>{playing ? <Pause size={13} fill="currentColor" /> : <Play size={13} fill="currentColor" />}</button>
      <button className="np-title" title={path} onClick={() => void openFile(path)}>
        <span>{tags?.title ?? stem(path)}</span>
        <em>{formatTime(time)}{duration > 0 ? ` / ${formatTime(duration)}` : ''}</em>
      </button>
      <button className="icon-btn tiny" title="Next" onClick={nextTrack}><SkipForward size={13} /></button>
      <button className="icon-btn tiny" title="Stop" onClick={stopAudio}><X size={13} /></button>
    </div>
  )
}
