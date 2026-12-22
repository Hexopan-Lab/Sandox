import { app, Menu, shell, type MenuItemConstructorOptions } from 'electron'

// The menu bar. Most items only name a command; the page runs it, so the menu, the palette and the keyboard all do the same thing.
// Electron's default menu is not used because its Reload (⌘R) throws away edits that are not saved yet.
export const installMenu = (run: (command: string) => void): void => {
  const isMac = process.platform === 'darwin'
  const item = (label: string, command: string, accelerator?: string): MenuItemConstructorOptions => ({ label, accelerator, click: () => run(command) })
  const line: MenuItemConstructorOptions = { type: 'separator' }
  const template: MenuItemConstructorOptions[] = [
    ...(isMac
      ? [
          {
            label: 'Sandox',
            submenu: [{ role: 'about' }, line, item('Settings…', 'settings', 'Cmd+,'), line, { role: 'services' }, line, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, line, { role: 'quit' }]
          } satisfies MenuItemConstructorOptions
        ]
      : []),
    {
      label: 'File',
      submenu: [
        item('New Note', 'new-note', 'CmdOrCtrl+N'),
        item('Quick Capture', 'capture', 'CmdOrCtrl+Shift+N'),
        item('New Folder', 'new-folder'),
        item('Add Files…', 'import'),
        line,
        item('Save Now', 'save', 'CmdOrCtrl+S'),
        item('Version History…', 'history'),
        item(isMac ? 'Reveal in Finder' : 'Reveal in Folder', 'reveal'),
        line,
        item('Switch Vault…', 'vault'),
        item('Close Tab', 'close', 'CmdOrCtrl+W'),
        ...(isMac ? [] : [line, item('Settings', 'settings', 'Ctrl+,'), { role: 'quit' } satisfies MenuItemConstructorOptions])
      ]
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        item('Write, Split or Read', 'mode', 'CmdOrCtrl+E'),
        item('Sidebar', 'sidebar', 'CmdOrCtrl+\\'),
        item('Outline and Links', 'inspector', 'CmdOrCtrl+Shift+I'),
        item('Focus Mode', 'focus', 'CmdOrCtrl+.'),
        line,
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        line,
        { role: 'togglefullscreen' },
        ...(app.isPackaged ? [] : [line, { role: 'reload' }, { role: 'toggleDevTools' }] satisfies MenuItemConstructorOptions[])
      ]
    },
    {
      label: 'Go',
      submenu: [
        item('Find Anything', 'palette', 'CmdOrCtrl+K'),
        item('Ask Your Vault', 'ask', 'CmdOrCtrl+J'),
        item('Search in All Files', 'search', 'CmdOrCtrl+Shift+F'),
        line,
        item('Back', 'back-in-history', 'CmdOrCtrl+Alt+Left'),
        item('Forward', 'forward-in-history', 'CmdOrCtrl+Alt+Right'),
        line,
        item('Home', 'home'),
        item('Inbox', 'inbox'),
        item('Library', 'library', 'CmdOrCtrl+Shift+L'),
        item('Link Graph', 'graph', 'CmdOrCtrl+G'),
        item('Knowledge Map', 'map', 'CmdOrCtrl+Shift+M')
      ]
    },
    { role: 'windowMenu', submenu: isMac ? [{ role: 'minimize' }, { role: 'zoom' }, line, { role: 'front' }] : [{ role: 'minimize' }] },
    { role: 'help', submenu: [{ label: 'Sandox on GitHub', click: () => void shell.openExternal('https://github.com/Hexopan-Lab/Sandox') }] }
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}
