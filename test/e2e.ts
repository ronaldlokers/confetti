import { setup } from '@nuxt/test-utils/e2e'
import { inject } from 'vitest'

// Every e2e file uses the one server the global setup built and started.
export const setupE2e = () => setup({ browser: true, host: inject('e2eHost') })

declare module 'vitest' {
  export interface ProvidedContext {
    e2eHost: string
  }
}
