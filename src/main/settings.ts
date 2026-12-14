import { app } from 'electron'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DEFAULT_APP_ICON } from '@shared/appIcons'
import type { Settings, SettingsPatch } from '@shared/types'

const defaults: Settings = {
  theme: 'dark',
  appIcon: DEFAULT_APP_ICON,
  editorFontSize: 15,
  recentVaults: [],
  lastVault: null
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
  const known = Object.fromEntries(Object.entries(raw).filter(([k]) => k in defaults)) as Partial<Settings>
  if (!Array.isArray(known.recentVaults)) delete known.recentVaults
  cache = { ...defaults, ...known }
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
  save({ ...s, ...patch })
  return load()
}

export const rememberVault = (root: string): void => {
  const s = load()
  save({ ...s, lastVault: root, recentVaults: [root, ...s.recentVaults.filter((v) => v !== root)].slice(0, 8) })
}
