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
  // G starts a sequence (G then I opens the inbox), so a key right after it is not a command of its own.
  const sequence = key.length === 1 ? { [`g-${key}`]: () => {} } : {}
  defineShortcuts(computed(() => enabled.value ? { ...sequence, [key]: handler } : {}))
  return enabled
}
