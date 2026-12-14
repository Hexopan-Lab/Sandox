import { DEFAULT_APP_ICON, type AppIconId } from '@shared/appIcons'
import { useStore } from '../store'
import amber from '../../../../resources/app-icons/amber.svg'
import daylight from '../../../../resources/app-icons/daylight.svg'
import emerald from '../../../../resources/app-icons/emerald.svg'
import ink from '../../../../resources/app-icons/ink.svg'
import midnight from '../../../../resources/app-icons/midnight.svg'
import orchid from '../../../../resources/app-icons/orchid.svg'
import sandox from '../../../../resources/app-icons/sandox.svg'
import sky from '../../../../resources/app-icons/sky.svg'
import sunset from '../../../../resources/app-icons/sunset.svg'
import teal from '../../../../resources/app-icons/teal.svg'
import violet from '../../../../resources/app-icons/violet.svg'

export const APP_ICON_URLS: Record<AppIconId, string> = { sandox, violet, teal, midnight, amber, emerald, ink, daylight, sky, orchid, sunset }

export const useAppIconUrl = (): string => APP_ICON_URLS[useStore((s) => s.settings?.appIcon ?? DEFAULT_APP_ICON)]
