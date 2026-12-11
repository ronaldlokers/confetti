import { PROJECT_PREFIX_MAX_LENGTH } from '~~/shared/constants/project'

/**
 * Suggests a card key prefix from a project name: initials of a multi-word name
 * ("Confetti docs" -> "CD"), the first three letters of a single word ("Test" -> "TES").
 * Appends a number while the suggestion is already taken. Empty when no valid prefix can be derived.
 */
export function suggestProjectPrefix(name: string, taken: readonly string[] = []) {
  const words = name
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
  const base = (words.length > 1 ? words.map(word => word[0]).join('') : (words[0] ?? '').slice(0, 3))
    .toUpperCase()
    .replace(/^[0-9]+/, '')
    .slice(0, PROJECT_PREFIX_MAX_LENGTH)

  if (base.length < 2) return ''

  const used = new Set(taken.map(prefix => prefix.toUpperCase()))
  let candidate = base
  for (let suffix = 2; used.has(candidate) && suffix < 100; suffix++) {
    // Shorten the base so the number still fits the prefix limit: ABCD taken gives ABC2.
    candidate = `${base.slice(0, PROJECT_PREFIX_MAX_LENGTH - String(suffix).length)}${suffix}`
  }

  return candidate
}
