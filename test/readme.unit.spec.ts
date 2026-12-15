import { existsSync, readFileSync } from 'node:fs'
import { expect, test } from 'vitest'

const readme = readFileSync('README.md', 'utf8')

test('every image the README shows exists', () => {
  const images = [...readme.matchAll(/(?:src|srcset)="([^"]+)"/g)].map(match => match[1])
  expect(images.length).toBeGreaterThan(0)
  expect(images.filter(path => !existsSync(path))).toEqual([])
})

test('the configuration table lists every variable compose.yaml passes to Confetti', () => {
  const passed = new Set(readFileSync('compose.yaml', 'utf8').match(/^\s+CONFETTI_\w+(?=:)/gm)!.map(name => name.trim()))
  const documented = [...readme.matchAll(/^\| `(CONFETTI_\w+)` \|/gm)].map(match => match[1])
  expect([...passed].filter(name => !documented.includes(name))).toEqual([])
})
