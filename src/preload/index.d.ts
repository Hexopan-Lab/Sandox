import type { SandoxApi } from '../shared/types'

declare global {
  interface Window {
    sandox: SandoxApi
  }
}
