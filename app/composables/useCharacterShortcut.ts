/** Single-character commands share one browser preference. Modifier shortcuts stay available. */
export function useCharacterShortcut(key: string, handler: () => void) {
  const enabled = useCookie('character-shortcuts', {
    default: () => true,
    maxAge: 60 * 60 * 24 * 365,
    sameSite: 'lax'
  })
  defineShortcuts(computed(() => enabled.value ? { [key]: handler } : {}))
  return enabled
}
