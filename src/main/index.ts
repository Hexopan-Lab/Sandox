import { app, BrowserWindow, dialog, ipcMain, nativeTheme, protocol, screen, session, shell, type Rectangle } from 'electron'
import { createReadStream, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { mkdir, stat, writeFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { Readable } from 'node:stream'
import { DEFAULT_APP_ICON } from '@shared/appIcons'
import { safeDecode } from '@shared/files'
import { nativeSource, resolveTheme } from '@shared/themes'
import type { McpConfig, SettingsPatch, VaultInfo } from '@shared/types'
import { iconPath, persistAppIcon, showAppIcon } from './appIcon'
import * as brain from './brain'
import { installMenu } from './menu'
import { getSettings, rememberVault, updateSettings } from './settings'
import * as tex from './tex'
import * as vault from './vault'

protocol.registerSchemesAsPrivileged([
  { scheme: 'vault', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } }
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

## The keys worth knowing
- **⌘/Ctrl + K** finds anything: files, text inside them, and every command
- **⌘/Ctrl + Shift + N** captures a thought into your Inbox
- **⌘/Ctrl + E** switches between writing, split and reading
- **⌘/Ctrl + J** asks a question about everything in here
- **⌘/Ctrl + Shift + I** shows the outline, backlinks and related files
- **⌘/Ctrl + .** hides everything but the page

## Try this
- Link notes with [[Ideas]] and tag them like #inbox. Rest the pointer on a link to look inside it
- Type \`/\` on an empty line for headings, tasks, tables and more, or paste a screenshot straight in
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
      'cache-control': 'no-cache',
      // NOTE: lets the page read pixels and samples of vault files, for covers and the sound visualiser
      'access-control-allow-origin': '*'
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

const boundsFile = (): string => join(app.getPath('userData'), 'window.json')

// Where the window was last time, unless that screen is no longer there.
const savedBounds = (): Partial<Rectangle> => {
  try {
    const b = JSON.parse(readFileSync(boundsFile(), 'utf8')) as Rectangle
    if (![b.x, b.y, b.width, b.height].every(Number.isFinite)) return {}
    const area = screen.getDisplayMatching(b).workArea
    const visible = b.x < area.x + area.width - 80 && b.x + b.width > area.x + 80 && b.y >= area.y - 10 && b.y < area.y + area.height - 80
    return visible ? b : {}
  } catch {
    return {}
  }
}

const createWindow = (): void => {
  const isMac = process.platform === 'darwin'
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    ...savedBounds(),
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
  let asking = false
  const created = win
  created.on('close', () => {
    try {
      if (!created.isFullScreen()) writeFileSync(boundsFile(), JSON.stringify(created.getNormalBounds()))
    } catch (err) {
      console.error('Could not remember the window position:', (err as Error).message)
    }
  })
  created.on('close', (event) => {
    if (flushed || created.webContents.isDestroyed() || created.webContents.isCrashed()) return
    event.preventDefault()
    if (asking) return
    asking = true
    const leave = (): void => {
      flushed = true
      if (!created.isDestroyed()) created.close()
      if (quitting) app.quit()
    }
    const onFlushed = (_e: unknown, unsaved: string[]): void => settle(unsaved)
    // NOTE: a page that does not answer may still be writing to a slow disk, so the user decides; closing silently would lose the text
    const timer = setTimeout(() => settle(null), 8000)
    const settle = (unsaved: string[] | null): void => {
      clearTimeout(timer)
      ipcMain.removeListener('app:flushed', onFlushed)
      if (created.isDestroyed() || !asking) return
      if (unsaved !== null && unsaved.length === 0) return leave()
      const choice = dialog.showMessageBoxSync(created, {
        type: 'warning',
        message: unsaved === null ? 'Sandox is still saving your notes' : 'Some notes could not be saved',
        detail: unsaved === null ? 'Closing now may lose your latest edits.' : `Your latest edits to ${unsaved.join(', ')} are not on disk yet. Check that the disk is connected and has free space.`,
        buttons: ['Keep Sandox open', 'Close without saving'],
        defaultId: 0,
        cancelId: 0
      })
      asking = false
      if (choice === 1) return leave()
      quitting = false
    }
    ipcMain.once('app:flushed', onFlushed)
    created.webContents.once('render-process-gone', () => settle([]))
    created.webContents.send('app:flush')
  })
  // NOTE: a page that crashed would stay blank until the app is restarted, so it is loaded again; everything but the last moment of typing is on disk
  let revived = 0
  created.webContents.on('render-process-gone', (_e, { reason }) => {
    console.error('The page stopped:', reason)
    if (asking || quitting || created.isDestroyed() || Date.now() - revived < 10_000) return
    revived = Date.now()
    created.webContents.reload()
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
  ipcMain.handle('vault:snapshot', (_e, rescan?: boolean) => vault.snapshot(rescan))
  ipcMain.handle('vault:entry', (_e, p: string) => vault.entry(p))
  ipcMain.handle('vault:createText', (_e, p: string, content: string) => vault.createText(p, content))
  ipcMain.handle('vault:versions', (_e, p: string) => vault.versions(p))
  ipcMain.handle('vault:readVersion', (_e, p: string, at: number) => vault.readVersion(p, at))
  ipcMain.handle('vault:mentions', (_e, p: string) => vault.mentions(p))
  ipcMain.handle('vault:unreadPdfs', () => vault.unreadPdfs())
  ipcMain.handle('vault:pdfPages', (_e, p: string) => vault.pdfPages(p))
  ipcMain.handle('vault:keepPdfPages', (_e, p: string, pages: string[]) => vault.keepPdfPages(p, pages))
  ipcMain.handle('vault:attach', (_e, name: string, bytes: Uint8Array) => vault.attach(name, bytes))
  ipcMain.handle('brain:status', () => brain.status())
  ipcMain.handle('brain:ask', (_e, id: number, question: string, only: string | null, history: { question: string; answer: string }[]) =>
    brain.ask(id, question, (limit) => vault.passages(question, limit, only), history, (event) => send('brain:event', event))
  )
  ipcMain.handle('brain:stop', (_e, id: number) => brain.stop(id))
  ipcMain.handle('vault:readText', (_e, p: string) => vault.readText(p))
  ipcMain.handle('vault:readDoc', (_e, p: string) => vault.readDoc(p))
  ipcMain.handle('vault:readBinary', (_e, p: string) => vault.readBinary(p))
  ipcMain.handle('vault:writeText', (_e, p: string, content: string, base?: string, keep?: boolean) => vault.writeText(p, content, base, keep))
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

// NOTE: two copies of the app would overwrite each other's settings and notes, so a second launch brings the first window forward
if (!app.requestSingleInstanceLock()) app.exit(0)
app.on('second-instance', () => {
  if (win === null || win.isDestroyed()) return
  if (win.isMinimized()) win.restore()
  win.focus()
})
app.on('will-quit', brain.shutdown)

let quitting = false
app.on('before-quit', () => {
  quitting = true
})

void app.whenReady().then(() => {
  nativeTheme.themeSource = nativeSource(getSettings().theme)
  protocol.handle('vault', serveVaultFile)
  const allowed = ['fullscreen', 'clipboard-sanitized-write']
  session.defaultSession.setPermissionRequestHandler((_contents, permission, answer) => answer(allowed.includes(permission)))
  registerIpc()
  installMenu((id) => send('app:command', id))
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
