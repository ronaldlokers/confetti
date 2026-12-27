import { globSync, readFileSync } from 'node:fs'
import { posix } from 'node:path'
import { describe, expect, test } from 'vitest'

import { connectors } from '#connectors'

const aliases: Record<string, string> = {
  '#connectors': 'server/connectors',
  '#server': 'server',
  '#shared': 'shared',
  '~~': '.',
  '@@': '.',
  '~': 'app',
  '@': 'app'
}

function resolveImport(file: string, specifier: string) {
  if (specifier.startsWith('.')) return posix.join(posix.dirname(file), specifier)
  const [root = '', ...rest] = specifier.split('/')
  return aliases[root] ? posix.join(aliases[root], ...rest) : undefined
}

/** What a core file may not do: import from the folder of one connector, or name one. */
function violations(file: string, source: string, ids: string[]) {
  const imports = [...source.matchAll(/(?:from|import|import\()\s*['"]([^'"]+)['"]/g)]
    .map(match => resolveImport(file, match[1]!))
    .filter(path => path?.startsWith('server/connectors/') && !/^server\/connectors\/index(\.ts)?$/.test(path))
    .map(path => `${file} imports ${path}`)
  const names = ids.filter(id => new RegExp(`\\b${id}\\b`, 'i').test(source)).map(id => `${file} names ${id}`)
  return [...imports, ...names]
}

describe('the boundary between Confetti and its connectors', () => {
  test('no core file imports from a connector or names one', () => {
    const files = globSync('{app,server,shared,lib}/**/*.{ts,vue}')
      // The colour themes are named after the editors and sites they come from, one of which is also a connector.
      .filter(file => !file.startsWith('server/connectors/') && !file.endsWith('.spec.ts') && file !== 'shared/constants/themes.ts')
    expect(files.length).toBeGreaterThan(100)
    expect(files.flatMap(file => violations(file, readFileSync(file, 'utf8'), connectors.map(({ id }) => id)))).toEqual([])
  })

  test.each([
    'import { x } from \'#connectors/acme/api\'',
    'import { x } from \'#server/connectors/acme\'',
    'import { x } from \'~~/server/connectors/acme\'',
    'import { x } from \'../connectors/acme\'',
    'const x = await import(\'../connectors/acme\')',
    'if (connector.id === \'acme\') return'
  ])('catches %s', (source) => {
    expect(violations('server/utils/file.ts', source, ['acme'])).toHaveLength(source.includes('import') ? 2 : 1)
  })

  test('allows the registry itself', () => {
    const source = 'import { connectors } from \'#connectors\'\nimport { readSecrets } from \'#server/services/connectors/secrets\''
    expect(violations('server/utils/file.ts', source, ['acme'])).toEqual([])
  })
})
