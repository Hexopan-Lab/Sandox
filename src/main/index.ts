import { app, BrowserWindow, dialog, ipcMain, nativeTheme, protocol, shell } from 'electron'
import { createReadStream, existsSync } from 'node:fs'
import { mkdir, stat, writeFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { Readable } from 'node:stream'
import { DEFAULT_APP_ICON } from '@shared/appIcons'
import { safeDecode } from '@shared/files'
import { nativeSource, resolveTheme } from '@shared/themes'
import type { McpConfig, SettingsPatch, VaultInfo } from '@shared/types'
import { iconPath, persistAppIcon, showAppIcon } from './appIcon'
import { getSettings, rememberVault, updateSettings } from './settings'
import * as tex from './tex'
import * as vault from './vault'

protocol.registerSchemesAsPrivileged([
  { scheme: 'vault', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }
])

let win: BrowserWindow | null = null

const send = (channel: string, ...args: unknown[]): void => {
  if (win !== null && !win.isDestroyed()) win.webContents.send(channel, ...args)
}

const openVault = async (root: string): Promise<VaultInfo> => {
  const info = await vault.loadVault(root, (paths) => send('vault:changed', paths))
  rememberVault(info.root)
  win?.setTitle(`${info.name} — Sandox`)
  return info
}

const WELCOME = `---
tags: [sandox, welcome]
---
# Welcome to your Sandox

**Sandox** is one quiet place for everything you keep: notes, PDFs, video, music, LaTeX, data. It all lives as plain files in this folder, so it works with Obsidian, git and any editor.

## The five keys worth knowing
- **⌘/Ctrl + K** finds anything: files, text inside them, and every command
- **⌘/Ctrl + Shift + N** captures a thought into your Inbox
- **⌘/Ctrl + E** switches between writing, split and reading
- **⌘/Ctrl + I** shows the outline, backlinks and related files
- **⌘/Ctrl + .** hides everything but the page

## Try this
- Link notes with [[Ideas]] and tag them like #inbox
- Write maths inline like $e^{i\\pi} + 1 = 0$ or as a block with \`$\`
- Drop a lecture video or a podcast in here, then press **⌘/Ctrl + Shift + T** while it plays to stamp the time into your note. Click the stamp later to jump back to that moment
- Link to a page of a PDF with \`[[paper.pdf#page=5]]\`; it opens beside your note

> [!tip] Everything stays on your computer
> No accounts, no cloud, no tracking.
`

const MIME: Record<string, string> = {
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/mp4', '.webm': 'video/webm', '.mkv': 'video/x-matroska', '.ogv': 'video/ogg',
  '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.wav': 'audio/wav', '.flac': 'audio/flac', '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg', '.opus': 'audio/ogg', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.svg': 'image/svg+xml', '.bmp': 'image/bmp', '.avif': 'image/avif', '.ico': 'image/x-icon', '.pdf': 'application/pdf',
  '.vtt': 'text/vtt'
}

// NOTE: answers Range requests itself, because seeking in audio and video needs partial responses
const serveVaultFile = async (request: Request): Promise<Response> => {
  try {
    const full = vault.resolveInVault(safeDecode(new URL(request.url).pathname.replace(/^\//, '')))
    const { size } = await stat(full)
    const headers: Record<string, string> = {
      'content-type': MIME[extname(full).toLowerCase()] ?? 'application/octet-stream',
      'accept-ranges': 'bytes',
      'cache-control': 'no-cache'
    }
    const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range') ?? '')
    if (range === null || (range[1] === '' && range[2] === '')) {
      const body = size === 0 ? null : (Readable.toWeb(createReadStream(full)) as ReadableStream)
      return new Response(body, { headers: { ...headers, 'content-length': String(size) } })
    }
    const start = range[1] === '' ? Math.max(0, size - Number(range[2])) : Number(range[1])
    const end = range[1] === '' || range[2] === '' ? size - 1 : Math.min(Number(range[2]), size - 1)
    if (start > end || start >= size) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } })
    return new Response(Readable.toWeb(createReadStream(full, { start, end })) as ReadableStream, {
      status: 206,
      headers: { ...headers, 'content-length': String(end - start + 1), 'content-range': `bytes ${start}-${end}/${size}` }
    })
  } catch {
    return new Response(null, { status: 404 })
  }
}

const createWindow = (): void => {
  const isMac = process.platform === 'darwin'
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 720,
    minHeight: 480,
    title: 'Sandox',
    show: false,
    backgroundColor: resolveTheme(getSettings().theme, nativeTheme.shouldUseDarkColors).palette.bg,
    titleBarStyle: isMac ? 'hiddenInset' : 'default',
    trafficLightPosition: { x: 14, y: 13 },
    autoHideMenuBar: !isMac,
    ...(isMac ? {} : { icon: iconPath(getSettings().appIcon) }),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true
    }
  })
  win.once('ready-to-show', () => win?.show())
  // NOTE: edits are saved a moment after typing stops, so the window waits for the page to write them before it closes
  let flushed = false
  const created = win
  created.on('close', (event) => {
    if (flushed || created.webContents.isDestroyed() || created.webContents.isCrashed()) return
    event.preventDefault()
    let done = false
    const finish = (): void => {
      if (done) return
      done = true
      flushed = true
      ipcMain.removeListener('app:flushed', finish)
      if (!created.isDestroyed()) created.close()
      if (quitting) app.quit()
    }
    ipcMain.once('app:flushed', finish)
    setTimeout(finish, 2000)
    created.webContents.send('app:flush')
  })
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:|^mailto:/.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (event, url) => {
    if (url !== win?.webContents.getURL()) {
      event.preventDefault()
      if (/^https?:|^mailto:/.test(url)) void shell.openExternal(url)
    }
  })
  if (process.env.ELECTRON_RENDERER_URL !== undefined) void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else void win.loadFile(join(__dirname, '../renderer/index.html'))
}

const registerIpc = (): void => {
  ipcMain.handle('vault:open', async () => {
    const result = await dialog.showOpenDialog({
      title: 'Open a vault folder',
      properties: ['openDirectory', 'createDirectory']
    })
    const picked = result.filePaths[0]
    return result.canceled || picked === undefined ? null : openVault(picked)
  })
  ipcMain.handle('vault:create', async () => {
    const result = await dialog.showSaveDialog({
      title: 'Create a new vault',
      buttonLabel: 'Create Vault',
      nameFieldLabel: 'Vault name',
      defaultPath: join(app.getPath('documents'), 'My Sandox')
    })
    if (result.canceled || result.filePath === undefined) return null
    await mkdir(result.filePath, { recursive: true })
    const welcome = join(result.filePath, 'Welcome.md')
    if (!existsSync(welcome)) await writeFile(welcome, WELCOME)
    return openVault(result.filePath)
  })
  ipcMain.handle('vault:load', (_e, root: string) => {
    // NOTE: the page may only reopen folders the user picked before, never an arbitrary path
    const { recentVaults, lastVault } = getSettings()
    if (root !== lastVault && !recentVaults.includes(root)) throw new Error('That folder has not been opened as a vault')
    return openVault(root)
  })
  ipcMain.handle('vault:snapshot', () => vault.snapshot())
  ipcMain.handle('vault:readText', (_e, p: string) => vault.readText(p))
  ipcMain.handle('vault:readDoc', (_e, p: string) => vault.readDoc(p))
  ipcMain.handle('vault:readBinary', (_e, p: string) => vault.readBinary(p))
  ipcMain.handle('vault:writeText', (_e, p: string, content: string, baseMtime?: number) => vault.writeText(p, content, baseMtime))
  ipcMain.handle('vault:mkdir', (_e, p: string) => vault.makeDir(p))
  ipcMain.handle('vault:rename', (_e, from: string, to: string) => vault.move(from, to))
  ipcMain.handle('vault:trash', (_e, p: string) => vault.trash(p))
  ipcMain.handle('vault:exists', (_e, p: string) => vault.exists(p))
  ipcMain.handle('vault:reveal', (_e, p: string) => vault.reveal(p))
  ipcMain.handle('vault:openExternal', (_e, p: string) => vault.openExternal(p))
  ipcMain.handle('vault:search', (_e, q: string) => vault.search(q))
  ipcMain.handle('vault:docx', (_e, p: string) => vault.docx(p))
  ipcMain.handle('vault:exportGraph', () => vault.exportGraph())
  ipcMain.handle('app:mcpConfig', (): McpConfig | null => {
    const script = join(__dirname, 'mcp.js')
    if (!vault.hasVault() || !existsSync(script)) return null
    return { command: process.execPath, args: [script, vault.currentRoot()], env: { ELECTRON_RUN_AS_NODE: '1' } }
  })
  ipcMain.handle('vault:importDialog', async (_e, dir: string) => {
    const result = await dialog.showOpenDialog({
      title: 'Add files to your vault',
      buttonLabel: 'Add to Sandox',
      properties: ['openFile', 'multiSelections']
    })
    return result.canceled ? [] : vault.importFiles(result.filePaths, dir)
  })
  ipcMain.handle('vault:importPaths', (_e, paths: string[], dir: string) => vault.importFiles(paths, dir))
  ipcMain.handle('settings:get', () => getSettings())
  ipcMain.handle('settings:update', async (_e, patch: SettingsPatch) => {
    if (patch.appIcon !== undefined) {
      await persistAppIcon(patch.appIcon)
      showAppIcon(patch.appIcon)
    }
    const next = updateSettings(patch)
    nativeTheme.themeSource = nativeSource(next.theme)
    return next
  })
  ipcMain.handle('tex:engine', () => tex.engine())
  ipcMain.handle('tex:compile', (_e, p: string) => tex.compile(p))
  ipcMain.handle('app:openUrl', (_e, url: string) => {
    if (/^https?:|^mailto:/.test(url)) return shell.openExternal(url)
  })
}

app.setName('Sandox')

let quitting = false
app.on('before-quit', () => {
  quitting = true
})

void app.whenReady().then(() => {
  nativeTheme.themeSource = nativeSource(getSettings().theme)
  protocol.handle('vault', serveVaultFile)
  registerIpc()
  createWindow()
  const { appIcon } = getSettings()
  showAppIcon(appIcon)
  // NOTE: an app update replaces the bundle and drops its custom icon, so a non-default choice is written back on every launch
  if (appIcon !== DEFAULT_APP_ICON) persistAppIcon(appIcon).catch((err: Error) => console.error('Could not restore the app icon:', err.message))
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => app.quit())

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
