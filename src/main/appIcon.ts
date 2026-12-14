import { app, BrowserWindow, nativeImage } from 'electron'
import { execFile } from 'node:child_process'
import { writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { DEFAULT_APP_ICON, type AppIconId } from '@shared/appIcons'
import amber from '../../resources/app-icons/amber.png?asset'
import daylight from '../../resources/app-icons/daylight.png?asset'
import emerald from '../../resources/app-icons/emerald.png?asset'
import ink from '../../resources/app-icons/ink.png?asset'
import midnight from '../../resources/app-icons/midnight.png?asset'
import orchid from '../../resources/app-icons/orchid.png?asset'
import sandox from '../../resources/app-icons/sandox.png?asset'
import sky from '../../resources/app-icons/sky.png?asset'
import sunset from '../../resources/app-icons/sunset.png?asset'
import teal from '../../resources/app-icons/teal.png?asset'
import violet from '../../resources/app-icons/violet.png?asset'

const ICONS: Record<AppIconId, string> = { sandox, violet, teal, midnight, amber, emerald, ink, daylight, sky, orchid, sunset }

const SET_BUNDLE_ICON = `function run([png, bundle]) {
  ObjC.import('AppKit')
  const image = png === '' ? undefined : $.NSImage.alloc.initWithContentsOfFile(png)
  if (!$.NSWorkspace.sharedWorkspace.setIconForFileOptions(image, bundle, 0)) throw new Error('Could not set the app icon on ' + bundle)
}`

export const iconPath = (id: AppIconId): string => ICONS[id]

export const showAppIcon = (id: AppIconId): void => {
  if (process.platform === 'darwin') app.dock?.setIcon(ICONS[id])
  else for (const w of BrowserWindow.getAllWindows()) w.setIcon(ICONS[id])
}

export const persistAppIcon = async (id: AppIconId): Promise<void> => {
  if (process.platform !== 'darwin' || !app.isPackaged) return
  const png = join(app.getPath('userData'), 'app-icon.png')
  if (id !== DEFAULT_APP_ICON) await writeFile(png, nativeImage.createFromPath(ICONS[id]).toPNG())
  await promisify(execFile)('osascript', ['-l', 'JavaScript', '-e', SET_BUNDLE_ICON, id === DEFAULT_APP_ICON ? '' : png, resolve(app.getPath('exe'), '../../..')])
}
