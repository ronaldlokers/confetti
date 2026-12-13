/** Up to two uppercase initials of a display name. */
export const initials = (name: string) => name.split(/\s+/).map(word => word[0]).slice(0, 2).join('').toUpperCase()

/** A stable avatar background for a display name. */
export function avatarGradient(name: string) {
  const hash = [...name].reduce((sum, char) => (sum * 31 + char.codePointAt(0)!) >>> 0, 0)
  return `var(--avatar-${hash % 6 + 1})`
}
