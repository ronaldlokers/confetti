import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

const read = (path: string) => readFileSync(new URL(`../public${path}`, import.meta.url))

it('lists icons that exist at the sizes it claims, with a maskable one', () => {
  const manifest = JSON.parse(read('/site.webmanifest').toString())
  const icons = [...manifest.icons, ...manifest.shortcuts.flatMap((shortcut: { icons: unknown[] }) => shortcut.icons)]
  for (const { src, sizes } of icons) {
    const png = read(src)
    // Width and height sit in the PNG header.
    expect(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`, src).toBe(sizes)
  }
  expect(manifest.icons.map((icon: { purpose?: string }) => icon.purpose)).toContain('maskable')
})
