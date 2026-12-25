import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, test } from 'vitest'

import { mcpSetup } from '~~/app/utils/mcp-setup'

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

test('the README shows the same MCP setup as the token dialogs', () => {
  const blocks = Object.values(mcpSetup('https://confetti.example.com/mcp', '<token>')).flat()
  expect(blocks.map(block => block.code).filter(code => !readme.includes(`\n${code}\n`))).toEqual([])
})

// GitHub's heading anchor: lower case, punctuation dropped, spaces become hyphens.
const anchor = (heading: string) => heading.trim().toLowerCase().replace(/[^\w\- ]/g, '').replace(/ /g, '-')

test('every relative link in the README and docs points to a file and heading that exist', () => {
  const files = ['README.md', ...readdirSync('docs').filter(name => name.endsWith('.md')).map(name => `docs/${name}`)]
  const broken = files.flatMap(file => [...readFileSync(file, 'utf8').matchAll(/\]\(([^)\s]+)\)/g)]
    .map(match => match[1]!)
    .filter(link => !/^[a-z]+:/.test(link))
    .filter((link) => {
      const [path, hash] = link.split('#')
      const target = path ? join(dirname(file), path) : file
      if (!existsSync(target)) return true
      if (!hash) return false
      const headings = [...readFileSync(target, 'utf8').matchAll(/^#+ (.+)$/gm)].map(match => anchor(match[1]!))
      return !headings.includes(hash)
    })
    .map(link => `${file}: ${link}`))
  expect(broken).toEqual([])
})
