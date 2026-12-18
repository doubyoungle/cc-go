import type { CcApi } from '../shared/types'

declare global {
  interface Window {
    cc: CcApi
  }
}

export {}
