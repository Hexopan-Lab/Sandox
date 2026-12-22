import { Bot, Copy, Keyboard, Monitor, Moon, Palette, PenLine, Share2, Sun, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { McpConfig } from '@shared/types'
import { version } from '../../../../package.json'
import { APP_ICONS } from '@shared/appIcons'
import { THEMES, type Theme } from '@shared/themes'
import { APP_ICON_URLS } from '../lib/appIcons'
import { COMMANDS, isMac, keysOf } from '../lib/commands'
import { MARKDOWN_SHORTCUTS } from '../lib/editorCommands'
import { reportError, toast, updateSettings, useStore } from '../store'

const Modal = ({ children, onClose, className = '' }: { children: React.ReactNode; onClose: () => void; className?: string }): React.JSX.Element => (
  <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
    <div className={`modal ${className}`}>{children}</div>
  </div>
)

const ThemeSwatch = ({ theme }: { theme: Theme | undefined }): React.JSX.Element | null => {
  if (theme === undefined) return null
  const p = theme.palette
  return (
    <span className="swatch" style={{ background: p.bg }}>
      <span className="swatch-rail" style={{ background: p.rail }} />
      <span className="swatch-side" style={{ background: p.sidebar }}>
        <i style={{ background: p.accent }} />
        <i style={{ background: p.faint }} />
        <i style={{ background: p.faint }} />
      </span>
      <span className="swatch-main">
        <b style={{ background: p['text-strong'] }} />
        <i style={{ background: p.muted }} />
        <i style={{ background: p.muted }} />
        <em style={{ background: p.accent }} />
      </span>
    </span>
  )
}

const AssistantSettings = (): React.JSX.Element => {
  const [config, setConfig] = useState<McpConfig | null>(null)
  const [write, setWrite] = useState(false)
  useEffect(() => {
    window.sandox.mcpConfig().then(setConfig, reportError)
  }, [])
  const json = config === null ? '' : JSON.stringify({ mcpServers: { sandox: { ...config, args: [...config.args, ...(write ? ['--write'] : [])] } } }, null, 2)
  return (
    <>
      <h2>Assistants</h2>
      <p className="muted">
        Sandox can serve this vault to any AI assistant that speaks the Model Context Protocol. The assistant can search your files, read notes, PDF pages and transcripts, and follow links between them. It runs on your computer and only while the assistant is using it.
      </p>
      <div className="field-title">Connection settings</div>
      {config === null ? (
        <p className="muted">Open a vault to see its connection settings.</p>
      ) : (
        <>
          <pre className="code mcp-config"><code>{json}</code></pre>
          <div className="row gap">
            <button className="btn small" onClick={() => void navigator.clipboard.writeText(json).then(() => toast('Connection settings copied', 'success'))}><Copy size={13} /> Copy</button>
            <label className="check"><input type="checkbox" checked={write} onChange={(e) => setWrite(e.target.checked)} /> Let the assistant create notes and add to them</label>
          </div>
          <p className="muted small">Paste this into the MCP settings of your assistant. Without the box ticked, the assistant can read but never change your files.</p>
        </>
      )}
      <div className="field-title">Knowledge graph</div>
      <p className="muted">Save every file, tag and link of this vault as one JSON file, for your own scripts or other tools.</p>
      <button
        className="btn small ghost"
        onClick={() =>
          void window.sandox.vault.exportGraph().then((path) => {
            toast(`Graph saved to ${path}`, 'success')
            void window.sandox.vault.reveal(path)
          }, reportError)
        }
      >
        <Share2 size={13} /> Export graph as JSON
      </button>
    </>
  )
}

export const SettingsModal = (): React.JSX.Element | null => {
  const open = useStore((s) => s.settingsOpen)
  const settings = useStore((s) => s.settings)
  const vault = useStore((s) => s.vault)
  const [tab, setTab] = useState<'appearance' | 'writing' | 'keys' | 'assistants'>('appearance')
  if (!open || settings === null) return null
  const close = (): void => useStore.setState({ settingsOpen: false })
  return (
    <Modal onClose={close} className="settings">
      <div className="settings-nav">
        <div className="settings-title">Settings</div>
        <button className={tab === 'appearance' ? 'on' : ''} onClick={() => setTab('appearance')}><Palette size={15} /> Appearance</button>
        <button className={tab === 'writing' ? 'on' : ''} onClick={() => setTab('writing')}><PenLine size={15} /> Writing</button>
        <button className={tab === 'keys' ? 'on' : ''} onClick={() => setTab('keys')}><Keyboard size={15} /> Shortcuts</button>
        <button className={tab === 'assistants' ? 'on' : ''} onClick={() => setTab('assistants')}><Bot size={15} /> Assistants</button>
        <div className="spacer" />
        {vault !== null && <div className="settings-vault muted small" title={vault.root}>Vault: {vault.root}</div>}
        <div className="settings-vault muted small">Version {version}</div>
      </div>
      <div className="settings-body">
        <button className="icon-btn settings-close" onClick={close}><X size={16} /></button>
        {tab === 'assistants' ? <AssistantSettings /> : tab === 'writing' ? (
          <>
            <h2>Writing</h2>
            <label className="check-row">
              <input type="checkbox" checked={settings.livePreview} onChange={(e) => void updateSettings({ livePreview: e.target.checked })} />
              <span>
                Live preview
                <br />
                <span className="muted">Shows headings, links, tasks, images, tables and maths as they will read while you write. The part under the cursor turns back into Markdown.</span>
              </span>
            </label>
            <div className="field-title">Folder for pasted pictures and dropped files</div>
            <input
              className="text-input narrow"
              defaultValue={settings.attachments}
              placeholder="Vault root"
              onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
              onBlur={(e) => void updateSettings({ attachments: e.target.value.trim() }).catch(reportError)}
            />
            <div className="field-title">Editor font size · {settings.editorFontSize}px</div>
            <input type="range" min={12} max={22} step={0.5} value={settings.editorFontSize} onChange={(e) => void updateSettings({ editorFontSize: Number(e.target.value) })} />
          </>
        ) : tab === 'keys' ? (
          <>
            <h2>Shortcuts</h2>
            <p className="muted">Every command is also in the palette: press {isMac ? '⌘K' : 'Ctrl K'} and type its name.</p>
            <div className="shortcuts">
              {[...COMMANDS.filter((c) => c.key !== undefined).map((c) => [keysOf(c) ?? '', c.title]), [`${isMac ? '⌘' : 'Ctrl '}1 – 9`, 'Go to tab'], [`${isMac ? '⌘' : 'Ctrl '}click`, 'Open a file or link beside']].map(([k, v]) => (
                <div key={v} className="shortcut"><kbd>{k}</kbd><span>{v}</span></div>
              ))}
            </div>
            <div className="field-title">While writing a note</div>
            <div className="shortcuts">
              {MARKDOWN_SHORTCUTS.map(([k, v]) => (
                <div key={v} className="shortcut"><kbd>{isMac ? `⌘${k}` : `Ctrl ${k.replace('⇧', 'Shift ').replace('⌥', 'Alt ')}`}</kbd><span>{v}</span></div>
              ))}
              <div className="shortcut"><kbd>/</kbd><span>Insert a heading, table, callout…</span></div>
              <div className="shortcut"><kbd>[[</kbd><span>Link to a file, or # for a heading in it</span></div>
            </div>
            <div className="field-title">While a video has focus</div>
            <div className="shortcuts">
              {[['Space', 'Play or pause'], ['← →', 'Back or forward 5 s'], ['J L', 'Back or forward 10 s'], ['↑ ↓', 'Volume'], ['< >', 'Slower or faster'], ['0 – 9', 'Jump to 0 – 90%'], ['F', 'Full screen'], ['M', 'Mute'], ['C', 'Subtitles']].map(([k, v]) => (
                <div key={v} className="shortcut"><kbd>{k}</kbd><span>{v}</span></div>
              ))}
            </div>
          </>
        ) : (
          <>
            <h2>Appearance</h2>
            <div className="field-title">Theme</div>
            <div className="theme-grid">
              <button className={`theme-card ${settings.theme === 'system' ? 'on' : ''}`} onClick={() => void updateSettings({ theme: 'system' })}>
                <span className="theme-preview split">
                  <ThemeSwatch theme={THEMES[1]} />
                  <ThemeSwatch theme={THEMES[0]} />
                </span>
                <span className="theme-name"><Monitor size={13} /> Match system</span>
              </button>
              {THEMES.map((t) => (
                <button key={t.id} className={`theme-card ${settings.theme === t.id ? 'on' : ''}`} onClick={() => void updateSettings({ theme: t.id })}>
                  <span className="theme-preview"><ThemeSwatch theme={t} /></span>
                  <span className="theme-name">{t.base === 'dark' ? <Moon size={13} /> : <Sun size={13} />} {t.name}</span>
                </button>
              ))}
            </div>
            <div className="field-title">App icon</div>
            <p className="muted">Shown in the Dock and the app switcher, and kept in the Dock after you quit.</p>
            <div className="icon-grid">
              {APP_ICONS.map((i) => (
                <button key={i.id} className={`icon-card ${settings.appIcon === i.id ? 'on' : ''}`} title={i.name} onClick={() => void updateSettings({ appIcon: i.id }).catch(reportError)}>
                  <img src={APP_ICON_URLS[i.id]} alt="" />
                  <span>{i.name}</span>
                </button>
              ))}
            </div>
          </>
        )}
      </div>
    </Modal>
  )
}

export const PromptDialog = (): React.JSX.Element | null => {
  const prompt = useStore((s) => s.prompt)
  const [value, setValue] = useState('')
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (prompt === null) return
    setValue(prompt.value)
    window.setTimeout(() => {
      const el = input.current
      if (el === null) return
      el.focus()
      const dot = prompt.value.lastIndexOf('.')
      el.setSelectionRange(0, prompt.selectStem === true && dot > 0 ? dot : prompt.value.length)
    }, 0)
  }, [prompt])
  if (prompt === null) return null
  const done = (v: string | null): void => {
    useStore.setState({ prompt: null })
    prompt.resolve(v)
  }
  return (
    <Modal onClose={() => done(null)} className="dialog">
      <form onSubmit={(e) => {
        e.preventDefault()
        done(value)
      }}>
        <h3>{prompt.title}</h3>
        {prompt.label !== undefined && <div className="muted small">{prompt.label}</div>}
        <input ref={input} className="text-input" value={value} onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && done(null)} />
        <div className="dialog-actions">
          <button type="button" className="btn ghost" onClick={() => done(null)}>Cancel</button>
          <button type="submit" className="btn">{prompt.confirm}</button>
        </div>
      </form>
    </Modal>
  )
}

export const ConfirmDialog = (): React.JSX.Element | null => {
  const box = useStore((s) => s.confirmBox)
  if (box === null) return null
  const done = (ok: boolean): void => {
    useStore.setState({ confirmBox: null })
    box.resolve(ok)
  }
  return (
    <Modal onClose={() => done(false)} className="dialog">
      <h3>{box.title}</h3>
      <p className="muted">{box.message}</p>
      <div className="dialog-actions">
        <button className="btn ghost" onClick={() => done(false)}>Cancel</button>
        <button autoFocus className={`btn ${box.danger === true ? 'danger' : ''}`} onClick={() => done(true)}>{box.confirm}</button>
      </div>
    </Modal>
  )
}

export const ContextMenu = (): React.JSX.Element | null => {
  const menu = useStore((s) => s.menu)
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ x: 0, y: 0 })
  useEffect(() => {
    if (menu === null) return
    const el = ref.current
    const w = el?.offsetWidth ?? 200
    const h = el?.offsetHeight ?? 200
    setPos({ x: Math.min(menu.x, window.innerWidth - w - 8), y: Math.min(menu.y, window.innerHeight - h - 8) })
    const close = (): void => useStore.setState({ menu: null })
    window.addEventListener('mousedown', close)
    window.addEventListener('blur', close)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('blur', close)
    }
  }, [menu])
  if (menu === null) return null
  return (
    <div ref={ref} className="context-menu" style={{ left: pos.x, top: pos.y }} onMouseDown={(e) => e.stopPropagation()}>
      {menu.items.map((item, i) =>
        item.separator === true ? (
          <div key={i} className="menu-sep" />
        ) : (
          <button
            key={i}
            className={`menu-item ${item.danger === true ? 'danger' : ''}`}
            onClick={() => {
              useStore.setState({ menu: null })
              item.action?.()
            }}
          >
            <span>{item.label}</span>
            {item.hint !== undefined && <kbd className="menu-hint">{item.hint}</kbd>}
          </button>
        )
      )}
    </div>
  )
}

export const Toasts = (): React.JSX.Element => {
  const toasts = useStore((s) => s.toasts)
  return (
    <div className="toasts">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.tone}`}>{t.message}</div>
      ))}
    </div>
  )
}
