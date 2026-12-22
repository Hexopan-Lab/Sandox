import { app } from 'electron'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { APP_ICONS, DEFAULT_APP_ICON } from '@shared/appIcons'
import { THEMES } from '@shared/themes'
import type { Settings, SettingsPatch } from '@shared/types'

const defaults: Settings = {
  theme: 'dark',
  appIcon: DEFAULT_APP_ICON,
  editorFontSize: 15,
  livePreview: true,
  attachments: 'Attachments',
  recentVaults: [],
  lastVault: null
}

// NOTE: settings come from a file anyone can edit and from the page, so each value is checked before it is used. The list of vaults is deliberately not accepted here.
const clean = (patch: Record<string, unknown>): SettingsPatch => {
  const out: SettingsPatch = {}
  if (patch.theme === 'system' || THEMES.some((t) => t.id === patch.theme)) out.theme = patch.theme as Settings['theme']
  if (APP_ICONS.some((i) => i.id === patch.appIcon)) out.appIcon = patch.appIcon as Settings['appIcon']
  if (typeof patch.editorFontSize === 'number' && patch.editorFontSize >= 8 && patch.editorFontSize <= 40) out.editorFontSize = patch.editorFontSize
  if (typeof patch.livePreview === 'boolean') out.livePreview = patch.livePreview
  if (typeof patch.attachments === 'string') out.attachments = patch.attachments.split(/[\\/]+/).filter((p) => p !== '' && !p.startsWith('.')).join('/')
  return out
}

const file = (): string => join(app.getPath('userData'), 'settings.json')

let cache: Settings | null = null

const load = (): Settings => {
  if (cache !== null) return cache
  let raw: Partial<Settings> = {}
  try {
    const parsed: unknown = existsSync(file()) ? JSON.parse(readFileSync(file(), 'utf8')) : {}
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) raw = parsed as Partial<Settings>
  } catch (err) {
    // NOTE: a damaged settings file must not stop the app from starting, so it falls back to the defaults
    console.error('Could not read settings, using defaults:', (err as Error).message)
  }
  cache = {
    ...defaults,
    ...clean(raw as Record<string, unknown>),
    recentVaults: Array.isArray(raw.recentVaults) ? raw.recentVaults.filter((v): v is string => typeof v === 'string') : [],
    lastVault: typeof raw.lastVault === 'string' ? raw.lastVault : null
  }
  return cache
}

const save = (s: Settings): void => {
  cache = s
  const tmp = `${file()}.tmp`
  writeFileSync(tmp, JSON.stringify(s, null, 2))
  renameSync(tmp, file())
}

export const getSettings = (): Settings => load()

export const updateSettings = (patch: SettingsPatch): Settings => {
  const s = load()
  save({ ...s, ...clean(patch as Record<string, unknown>) })
  return load()
}

export const rememberVault = (root: string): void => {
  const s = load()
  save({ ...s, lastVault: root, recentVaults: [root, ...s.recentVaults.filter((v) => v !== root)].slice(0, 8) })
}
