/** Single-character commands share one browser preference. Modifier shortcuts stay available. */
export function useCharacterShortcutsEnabled() {
  return useCookie('character-shortcuts', {
    default: () => true,
    maxAge: 60 * 60 * 24 * 365,
    sameSite: 'lax'
  })
}

export function useCharacterShortcut(key: string, handler: () => void) {
  const enabled = useCharacterShortcutsEnabled()
  defineShortcuts(computed(() => enabled.value ? { [key]: handler } : {}))
  return enabled
}
