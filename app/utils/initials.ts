/** Up to two uppercase initials of a display name. */
export const initials = (name: string) => name.split(/\s+/).map(word => word[0]).slice(0, 2).join('').toUpperCase()

// Order matters only for stability: changing it recolours everyone. "Ronald Lokers" lands on the brand gradient.
const AVATAR_GRADIENTS = [
  ['#0e7490', '#4f46e5'],
  ['#be185d', '#f97316'],
  ['#047857', '#0e7490'],
  ['#4f46e5', '#c026d3'],
  ['#a855ff', '#ff8a00'],
  ['#b45309', '#dc2626']
] as const

/** A stable avatar background for a display name. */
export function avatarGradient(name: string) {
  const hash = [...name].reduce((sum, char) => (sum * 31 + char.codePointAt(0)!) >>> 0, 0)
  const [from, to] = AVATAR_GRADIENTS[hash % AVATAR_GRADIENTS.length]!
  return `linear-gradient(120deg, ${from}, ${to})`
}
