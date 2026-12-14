export type AppIconId = 'sandox' | 'violet' | 'teal' | 'midnight' | 'amber' | 'emerald' | 'ink' | 'daylight' | 'sky' | 'orchid' | 'sunset'

export interface AppIcon {
  id: AppIconId
  name: string
}

export const APP_ICONS: AppIcon[] = [
  { id: 'sandox', name: 'Sandox' },
  { id: 'violet', name: 'Violet' },
  { id: 'teal', name: 'Teal Fan' },
  { id: 'midnight', name: 'Midnight' },
  { id: 'amber', name: 'Amber' },
  { id: 'emerald', name: 'Emerald Notes' },
  { id: 'ink', name: 'Ink Rose' },
  { id: 'daylight', name: 'Daylight' },
  { id: 'sky', name: 'Sky Spark' },
  { id: 'orchid', name: 'Orchid Tasks' },
  { id: 'sunset', name: 'Sunset' }
]

export const DEFAULT_APP_ICON: AppIconId = 'sandox'
