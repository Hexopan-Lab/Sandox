export type ThemeBase = 'dark' | 'light'

export type ThemeId = 'dark' | 'light' | 'rose' | 'midnight' | 'forest' | 'ember' | 'graphite' | 'paper' | 'sky' | 'sage' | 'plum' | 'ocean' | 'mocha' | 'nebula' | 'slate' | 'blush' | 'lavender' | 'mint' | 'apricot' | 'sand'

export type ThemeMode = ThemeId | 'system'

export interface Palette {
  bg: string
  rail: string
  sidebar: string
  panel: string
  'panel-raised': string
  text: string
  'text-strong': string
  muted: string
  faint: string
  accent: string
  'accent-strong': string
  'accent-text': string
  'code-bg': string
}

export interface Theme {
  id: ThemeId
  name: string
  base: ThemeBase
  palette: Palette
}

const NIGHT: Theme = {
  id: 'dark',
  name: 'Sandox Night',
  base: 'dark',
  palette: { bg: '#100f18', rail: '#0b0a12', sidebar: '#13121c', panel: '#161520', 'panel-raised': '#1e1c2b', text: '#d8d5e8', 'text-strong': '#f5f3ff', muted: '#908bab', faint: '#5e5a76', accent: '#8d7ef7', 'accent-strong': '#7a68f0', 'accent-text': '#b5abff', 'code-bg': '#0c0b13' }
}

export const THEMES: Theme[] = [
  NIGHT,
  {
    id: 'light',
    name: 'Sandox Day',
    base: 'light',
    palette: { bg: '#fdfcff', rail: '#efedf7', sidebar: '#f6f5fb', panel: '#ffffff', 'panel-raised': '#ffffff', text: '#2c2942', 'text-strong': '#13102a', muted: '#6d6987', faint: '#a4a0bb', accent: '#6553e6', 'accent-strong': '#5543d8', 'accent-text': '#5543d8', 'code-bg': '#f5f4fa' }
  },
  {
    id: 'rose',
    name: 'Rose Cards',
    base: 'dark',
    palette: { bg: '#170f14', rail: '#110a0e', sidebar: '#1b1218', panel: '#1f151b', 'panel-raised': '#2a1c24', text: '#ecd9e0', 'text-strong': '#fff3f6', muted: '#b08e9b', faint: '#6f5560', accent: '#f4566e', 'accent-strong': '#e23a55', 'accent-text': '#ff9aab', 'code-bg': '#120b0f' }
  },
  {
    id: 'midnight',
    name: 'Midnight',
    base: 'dark',
    palette: { bg: '#0b1120', rail: '#070c18', sidebar: '#0e1526', panel: '#111a2e', 'panel-raised': '#17223a', text: '#d3dcef', 'text-strong': '#f2f6ff', muted: '#8594b3', faint: '#4f5d7c', accent: '#4fa3ff', 'accent-strong': '#2f86f0', 'accent-text': '#8cc4ff', 'code-bg': '#080d19' }
  },
  {
    id: 'forest',
    name: 'Forest',
    base: 'dark',
    palette: { bg: '#0d1612', rail: '#09100d', sidebar: '#101b16', panel: '#13201a', 'panel-raised': '#1a2b23', text: '#d4e6dc', 'text-strong': '#effaf3', muted: '#86a596', faint: '#506b5e', accent: '#3fcf8e', 'accent-strong': '#26b673', 'accent-text': '#83e6b6', 'code-bg': '#0a110e' }
  },
  {
    id: 'ember',
    name: 'Ember',
    base: 'dark',
    palette: { bg: '#15110d', rail: '#0f0c09', sidebar: '#1a1510', panel: '#1e1813', 'panel-raised': '#29211a', text: '#eadfd3', 'text-strong': '#fff7ee', muted: '#ad9a86', faint: '#6e5f50', accent: '#ff8a3d', 'accent-strong': '#f06d1f', 'accent-text': '#ffb27f', 'code-bg': '#100c09' }
  },
  {
    id: 'graphite',
    name: 'Graphite',
    base: 'dark',
    palette: { bg: '#141414', rail: '#0e0e0e', sidebar: '#181818', panel: '#1c1c1c', 'panel-raised': '#252525', text: '#dedede', 'text-strong': '#ffffff', muted: '#9a9a9a', faint: '#5f5f5f', accent: '#e6e6e6', 'accent-strong': '#c9c9c9', 'accent-text': '#ffffff', 'code-bg': '#0f0f0f' }
  },
  {
    id: 'paper',
    name: 'Paper',
    base: 'light',
    palette: { bg: '#fbf7ef', rail: '#efe7d8', sidebar: '#f5efe3', panel: '#fffdf8', 'panel-raised': '#fffdf8', text: '#3b3226', 'text-strong': '#1f1910', muted: '#7d6f5b', faint: '#b4a68f', accent: '#c2412d', 'accent-strong': '#a8331f', 'accent-text': '#a8331f', 'code-bg': '#f3ecdf' }
  },
  {
    id: 'sky',
    name: 'Sky',
    base: 'light',
    palette: { bg: '#f7fafe', rail: '#e6eef9', sidebar: '#eef4fc', panel: '#ffffff', 'panel-raised': '#ffffff', text: '#24324a', 'text-strong': '#0f1a2e', muted: '#61728f', faint: '#9fb0c9', accent: '#2f7cf6', 'accent-strong': '#1f66db', 'accent-text': '#1f66db', 'code-bg': '#eef3fa' }
  },
  {
    id: 'sage',
    name: 'Sage',
    base: 'light',
    palette: { bg: '#f6f8f4', rail: '#e5ece0', sidebar: '#eef3ea', panel: '#ffffff', 'panel-raised': '#ffffff', text: '#2c3a2f', 'text-strong': '#15211a', muted: '#66786a', faint: '#a3b2a5', accent: '#2f8f5b', 'accent-strong': '#23774a', 'accent-text': '#23774a', 'code-bg': '#edf2ea' }
  },
  {
    id: 'plum',
    name: 'Plum',
    base: 'dark',
    palette: { bg: '#160f1a', rail: '#100a13', sidebar: '#1a121f', panel: '#1e1524', 'panel-raised': '#281c30', text: '#e6d8ec', 'text-strong': '#fbf2ff', muted: '#a68fb2', faint: '#6a5572', accent: '#c06cf0', 'accent-strong': '#a94fe0', 'accent-text': '#dba6ff', 'code-bg': '#110b14' }
  },
  {
    id: 'ocean',
    name: 'Ocean',
    base: 'dark',
    palette: { bg: '#0b1517', rail: '#071012', sidebar: '#0e1a1d', panel: '#111f22', 'panel-raised': '#172a2e', text: '#d2e6e8', 'text-strong': '#effbfc', muted: '#83a4a8', faint: '#4e6a6e', accent: '#2cc5c9', 'accent-strong': '#0f8f94', 'accent-text': '#7fe3e5', 'code-bg': '#081113' }
  },
  {
    id: 'mocha',
    name: 'Mocha',
    base: 'dark',
    palette: { bg: '#17120f', rail: '#100c0a', sidebar: '#1c1612', panel: '#211a15', 'panel-raised': '#2c231d', text: '#e8ddd4', 'text-strong': '#fff8f1', muted: '#a8978a', faint: '#6c5d52', accent: '#d9a066', 'accent-strong': '#b07438', 'accent-text': '#f0c79b', 'code-bg': '#120e0b' }
  },
  {
    id: 'nebula',
    name: 'Nebula',
    base: 'dark',
    palette: { bg: '#0e0d1f', rail: '#090816', sidebar: '#121126', panel: '#15142c', 'panel-raised': '#1d1b3a', text: '#d9d6f2', 'text-strong': '#f6f4ff', muted: '#9390bd', faint: '#5b5882', accent: '#f472b6', 'accent-strong': '#db4b97', 'accent-text': '#ffa8d6', 'code-bg': '#0a0918' }
  },
  {
    id: 'slate',
    name: 'Slate',
    base: 'dark',
    palette: { bg: '#13161b', rail: '#0d1014', sidebar: '#171a20', panel: '#1b1f26', 'panel-raised': '#242932', text: '#d9dee6', 'text-strong': '#f7f9fc', muted: '#939cab', faint: '#5a6270', accent: '#ff7a6b', 'accent-strong': '#e2554a', 'accent-text': '#ffaca2', 'code-bg': '#0e1115' }
  },
  {
    id: 'blush',
    name: 'Blush',
    base: 'light',
    palette: { bg: '#fffafb', rail: '#f6e9ed', sidebar: '#fbf1f4', panel: '#ffffff', 'panel-raised': '#ffffff', text: '#3a2a31', 'text-strong': '#22121a', muted: '#82646f', faint: '#bba3ac', accent: '#e11d48', 'accent-strong': '#be123c', 'accent-text': '#be123c', 'code-bg': '#f8edf1' }
  },
  {
    id: 'lavender',
    name: 'Lavender',
    base: 'light',
    palette: { bg: '#faf8fe', rail: '#ece7f8', sidebar: '#f3f0fb', panel: '#ffffff', 'panel-raised': '#ffffff', text: '#322b47', 'text-strong': '#1a1430', muted: '#6f6889', faint: '#aaa3c2', accent: '#8b5cf6', 'accent-strong': '#7c3aed', 'accent-text': '#6d28d9', 'code-bg': '#f1eef9' }
  },
  {
    id: 'mint',
    name: 'Mint',
    base: 'light',
    palette: { bg: '#f5fbf9', rail: '#e2f1ec', sidebar: '#ecf7f3', panel: '#ffffff', 'panel-raised': '#ffffff', text: '#233a34', 'text-strong': '#10241f', muted: '#5f7c74', faint: '#9fbab2', accent: '#0d9488', 'accent-strong': '#0f766e', 'accent-text': '#0f766e', 'code-bg': '#eaf5f1' }
  },
  {
    id: 'apricot',
    name: 'Apricot',
    base: 'light',
    palette: { bg: '#fffaf6', rail: '#f7e9dd', sidebar: '#fcf2ea', panel: '#ffffff', 'panel-raised': '#ffffff', text: '#3d2e24', 'text-strong': '#22160e', muted: '#856d5d', faint: '#c0a898', accent: '#ea6c2b', 'accent-strong': '#c9541a', 'accent-text': '#b44a14', 'code-bg': '#f9eee5' }
  },
  {
    id: 'sand',
    name: 'Sand',
    base: 'light',
    palette: { bg: '#fbf8f3', rail: '#efe8dc', sidebar: '#f6f1e8', panel: '#fffdf9', 'panel-raised': '#fffdf9', text: '#3a342b', 'text-strong': '#1e1a13', muted: '#7b7262', faint: '#b5ab98', accent: '#0e7490', 'accent-strong': '#155e75', 'accent-text': '#155e75', 'code-bg': '#f2ece1' }
  }
]

export const themeById = (id: ThemeId): Theme => THEMES.find((t) => t.id === id) ?? NIGHT

export const resolveTheme = (mode: ThemeMode, systemDark: boolean): Theme => themeById(mode === 'system' ? (systemDark ? 'dark' : 'light') : mode)

export const nativeSource = (mode: ThemeMode): 'system' | ThemeBase => (mode === 'system' ? 'system' : themeById(mode).base)
