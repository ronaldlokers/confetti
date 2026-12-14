import { randomInt } from 'node:crypto'

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
const CHARACTERS = `${LETTERS}0123456789`

// A random four-character project prefix. Prefixes are unique per installation and test files share one
// database, so a test that commits a project uses its own prefix instead of a fixed one such as CF.
export function uniquePrefix() {
  return LETTERS[randomInt(LETTERS.length)] + Array.from({ length: 3 }, () => CHARACTERS[randomInt(CHARACTERS.length)]).join('')
}
