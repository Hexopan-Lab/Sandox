import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import type { SandoxApi } from '@shared/types'

const listen = <A extends unknown[]>(channel: string, listener: (...args: A) => void): (() => void) => {
  const wrapped = (_e: IpcRendererEvent, ...args: unknown[]): void => listener(...(args as A))
  ipcRenderer.on(channel, wrapped)
  return () => ipcRenderer.removeListener(channel, wrapped)
}

const api: SandoxApi = {
  platform: process.platform,
  vault: {
    open: () => ipcRenderer.invoke('vault:open'),
    create: () => ipcRenderer.invoke('vault:create'),
    load: (root) => ipcRenderer.invoke('vault:load', root),
    snapshot: () => ipcRenderer.invoke('vault:snapshot'),
    readText: (p) => ipcRenderer.invoke('vault:readText', p),
    readDoc: (p) => ipcRenderer.invoke('vault:readDoc', p),
    readBinary: (p) => ipcRenderer.invoke('vault:readBinary', p),
    writeText: (p, c, base) => ipcRenderer.invoke('vault:writeText', p, c, base),
    mkdir: (p) => ipcRenderer.invoke('vault:mkdir', p),
    rename: (from, to) => ipcRenderer.invoke('vault:rename', from, to),
    trash: (p) => ipcRenderer.invoke('vault:trash', p),
    exists: (p) => ipcRenderer.invoke('vault:exists', p),
    reveal: (p) => ipcRenderer.invoke('vault:reveal', p),
    openExternal: (p) => ipcRenderer.invoke('vault:openExternal', p),
    search: (q) => ipcRenderer.invoke('vault:search', q),
    docx: (p) => ipcRenderer.invoke('vault:docx', p),
    exportGraph: () => ipcRenderer.invoke('vault:exportGraph'),
    importDialog: (dir) => ipcRenderer.invoke('vault:importDialog', dir),
    importPaths: (paths, dir) => ipcRenderer.invoke('vault:importPaths', paths, dir),
    pathForFile: (file) => webUtils.getPathForFile(file),
    onChanged: (listener) => listen('vault:changed', listener)
  },
  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    update: (patch) => ipcRenderer.invoke('settings:update', patch)
  },
  tex: {
    engine: () => ipcRenderer.invoke('tex:engine'),
    compile: (p) => ipcRenderer.invoke('tex:compile', p)
  },
  openUrl: (url) => ipcRenderer.invoke('app:openUrl', url),
  mcpConfig: () => ipcRenderer.invoke('app:mcpConfig'),
  onFlush: (listener) =>
    listen('app:flush', () => {
      void listener().finally(() => ipcRenderer.send('app:flushed'))
    })
}

contextBridge.exposeInMainWorld('sandox', api)
