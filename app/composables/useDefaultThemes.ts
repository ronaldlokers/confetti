import type { DefaultThemes } from '#shared/contracts/admin'

/** The install-wide themes, for anyone who has not picked their own. One key, so sent once. */
export function useDefaultThemes() {
  return useFetch<DefaultThemes>('/api/default-themes', { key: 'default-themes' })
}
