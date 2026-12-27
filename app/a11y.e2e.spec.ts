import { url } from '@nuxt/test-utils/e2e'
import { describe, expect, test } from 'vitest'

import { LABEL_COLORS } from '~~/shared/constants/project'
import { THEMES } from '~~/shared/constants/themes'
import { card } from '~~/server/database/schema/card'
import { type CreatedRows, database, registerCleanup } from '~~/test/e2e-cleanup'
import { setupE2e } from '~~/test/e2e'
import { withDefaultThemes } from '~~/test/helpers/administration'
import { violations } from '~~/test/helpers/axe'
import { seedCardPage } from '~~/test/helpers/card-page'
import { statusIdOf } from '~~/test/helpers/status'
import { type E2ePage, openPage } from '~~/test/helpers/page'
import { uniquePrefix } from '~~/test/helpers/prefix'

const prefix = uniquePrefix()

let rows: CreatedRows = {}
registerCleanup(() => {
  const taken = rows
  rows = {}
  return taken
})

type ColorScheme = 'light' | 'dark'
const colorSchemes: ColorScheme[] = ['light', 'dark']

// Colour pairs axe cannot see: non-text contrast (focus ring, status icons), and states not on screen at rest
// (selected rows, hovered and pressed buttons). [foreground, background, minimum ratio] as CSS colours.
const SURFACES = ['--ui-bg', '--ui-bg-muted', '--ui-bg-elevated', '--ui-bg-accented', '--cf-tint']
const TOKEN_PAIRS: [string, string, number][] = [
  // Text on every surface; on a selected row (--cf-tint) the dimmed key reads as muted, see theme.css.
  ...['--ui-text', '--ui-text-muted', '--ui-primary', '--ui-error', '--ui-warning', '--cf-progress']
    .flatMap(text => SURFACES.map((surface): [string, string, number] => [text, surface, 4.5])),
  ...SURFACES.slice(0, 4).map((surface): [string, string, number] => ['--ui-text-dimmed', surface, 4.5]),
  // Labels on solid fills: buttons in every state, the done pill, the in-progress pill, the keycap on a button.
  ...['--cf-button', '--cf-button-hover', '--cf-button-active']
    .map((fill): [string, string, number] => ['--cf-on-button', fill, 4.5]),
  ['--cf-on-done', '--cf-done', 4.5],
  ['--cf-progress', '--cf-progress-soft', 4.5],
  ['--cf-keycap-label', '--cf-keycap', 4.5],
  // A progress bar's fill against its track.
  ['--cf-bar', '--ui-border', 3],
  // Focus ring and the done status icon need 3:1 against what they sit on.
  ...SURFACES.map((surface): [string, string, number] => ['--cf-ring', surface, 3]),
  ...SURFACES.slice(0, 4).map((surface): [string, string, number] => ['--cf-done', surface, 3]),
  // Label and epic swatches are markers beside their name: 3:1 on every surface, the selected row (--cf-tint) included.
  // A hovered row (--cf-wash, half the tint) lies between its surface and the tint, so it passes when both do.
  // An epic's progress bar fills its track (--ui-border) with the swatch.
  ...LABEL_COLORS.flatMap(color => [...SURFACES, '--ui-border'].map((surface): [string, string, number] => [`--swatch-${color}`, surface, 3]))
]

// Contrast ratios below the minimum, as "foreground on background: ratio" lines, resolved by the browser (color-mix included).
async function lowContrastPairs(page: E2ePage, checked = TOKEN_PAIRS) {
  return page.evaluate((pairs) => {
    const probe = document.body.appendChild(document.createElement('span'))
    const rgb = (variable: string) => {
      probe.style.color = `var(${variable})`
      const color = getComputedStyle(probe).color
      const numbers = color.match(/[\d.]+/g)!.map(Number)
      // Chrome gives color-mix() results as color(srgb r g b) with 0 to 1 channels.
      return color.startsWith('color(') ? numbers.slice(0, 3) : numbers.slice(0, 3).map(channel => channel / 255)
    }
    const luminance = (variable: string) => {
      const [r, g, b] = rgb(variable).map(c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
    }
    const low = pairs.flatMap(([foreground, background, minimum]) => {
      const [light, dark] = [luminance(foreground), luminance(background)].sort((a, b) => b - a)
      const ratio = (light! + 0.05) / (dark! + 0.05)
      return ratio < minimum ? [`${foreground} on ${background}: ${ratio.toFixed(2)}`] : []
    })
    probe.remove()
    return low
  }, checked)
}

// Swatches as the page renders them, against the colour actually behind each one (translucent layers composited):
// how many were checked, and "colour on backdrop: ratio" lines below 3:1.
async function swatchContrast(page: E2ePage) {
  return page.evaluate(() => {
    const parse = (color: string) => {
      const numbers = color.match(/[\d.]+/g)!.map(Number)
      // Chrome gives color-mix() results as color(srgb r g b / a) with 0 to 1 channels.
      const rgb = color.startsWith('color(') ? numbers.slice(0, 3).map(channel => channel * 255) : numbers.slice(0, 3)
      return { rgb, alpha: numbers[3] ?? 1 }
    }
    const backdrop = (element: Element) => {
      const layers = []
      for (let node = element.parentElement; node; node = node.parentElement) {
        const layer = parse(getComputedStyle(node).backgroundColor)
        if (layer.alpha > 0) layers.unshift(layer)
        if (layer.alpha >= 1) break
      }
      // The browser canvas is white when nothing is opaque.
      return layers.reduce((under, { rgb, alpha }) => rgb.map((channel, index) => channel * alpha + under[index]! * (1 - alpha)), [255, 255, 255])
    }
    const luminance = (rgb: number[]) => {
      const [r, g, b] = rgb.map(channel => channel / 255).map(c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
    }
    const swatches = [...document.querySelectorAll<HTMLElement>('[style*="--swatch-"]')]
    const low = swatches.flatMap((swatch) => {
      const under = backdrop(swatch)
      const [light, dark] = [luminance(parse(getComputedStyle(swatch).backgroundColor).rgb), luminance(under)].sort((a, b) => b - a)
      const ratio = (light! + 0.05) / (dark! + 0.05)
      return ratio < 3 ? [`${swatch.style.backgroundColor} on rgb(${under.map(Math.round).join(', ')}): ${ratio.toFixed(2)}`] : []
    })
    return { checked: swatches.length, low }
  })
}

// A project with an epic, an issue in it with a task, and an issue in progress: CF-1 to CF-4.
async function seedProject(colorScheme: ColorScheme = 'light') {
  const { page, projectId } = await seedCardPage(next => (rows = next), { prefix, context: { colorScheme } })
  const [epic] = await database.insert(card).values({
    projectId, number: 1, rank: 1, title: 'Epic one', type: 'epic', backlogSection: 'ready'
  }).returning({ id: card.id })
  const [issue] = await database.insert(card).values({
    projectId, number: 2, rank: 2, title: 'Issue two', type: 'issue', epicId: epic!.id, backlogSection: 'ready'
  }).returning({ id: card.id })
  await database.insert(card).values([
    { projectId, number: 3, rank: 3, title: 'Task three', type: 'task', parentCardId: issue!.id, backlogSection: 'ready' },
    { projectId, number: 4, rank: 4, title: 'Issue four', type: 'issue', backlogSection: 'ready', statusId: await statusIdOf(database, projectId, 'in_progress') }
  ])
  await page.setViewportSize({ width: 1280, height: 900 })
  return { page, projectId }
}

describe('accessibility', async () => {
  await setupE2e()

  test.each(colorSchemes)('the sign-in pages have no axe violations in %s mode', async (colorScheme) => {
    const page = await openPage('/login', { colorScheme })
    expect(await violations(page)).toEqual([])
    await page.goto(url('/register'), { waitUntil: 'hydration' })
    expect(await violations(page)).toEqual([])
  })

  test.each(colorSchemes)('the theme colours meet WCAG AA contrast in %s mode', async (colorScheme) => {
    const page = await openPage('/login', { colorScheme })
    expect(await page.evaluate(() => document.documentElement.classList.contains('dark'))).toBe(colorScheme === 'dark')
    expect(await lowContrastPairs(page)).toEqual([])
    // The track of a switch that is off, light theme only.
    if (colorScheme === 'light') {
      expect(await lowContrastPairs(page, SURFACES.slice(0, 4).map(surface => ['--cf-switch-off', surface, 3]))).toEqual([])
    }
  })

  test.each(colorSchemes)('every %s theme meets WCAG AA contrast', { timeout: 90_000 }, async (colorScheme) => {
    await withDefaultThemes(async () => {
      const page = await openPage('/login', { colorScheme })
      const checked = colorScheme === 'light'
        ? [...TOKEN_PAIRS, ...SURFACES.slice(0, 4).map((surface): [string, string, number] => ['--cf-switch-off', surface, 3])]
        : TOKEN_PAIRS
      // Canvas and Done together: the colour-blind themes keep Confetti's canvas.
      const paint = () => page.evaluate(() => ['--ui-bg', '--cf-done']
        .map(token => getComputedStyle(document.documentElement).getPropertyValue(token)).join())
      const found: Record<string, string[]> = {}
      const paints: string[] = []
      for (const { id } of THEMES[colorScheme]) {
        await page.evaluate(([name, value]) => document.documentElement.setAttribute(name!, value!), [`data-${colorScheme}-theme`, id])
        paints.push(await paint())
        found[id] = await lowContrastPairs(page, checked)
      }
      expect(found).toEqual(Object.fromEntries(THEMES[colorScheme].map(({ id }) => [id, []])))
      // Every other theme really repaints: a missing CSS block would pass on the default's colours.
      expect(paints.slice(1)).not.toContain(paints[0])
    })
  })

  test.each(colorSchemes)('every signed-in V1 page has no axe violations in %s mode', { timeout: 120_000 }, async (colorScheme) => {
    const { page, projectId } = await seedProject(colorScheme)
    expect(await page.evaluate(() => document.documentElement.classList.contains('dark'))).toBe(colorScheme === 'dark')
    const found: Record<string, string[]> = {}
    const swatches: Record<string, { checked: number, low: string[] }> = {}
    // The pages that show the epic's colour load it after hydration: wait for it, so the swatch check has something to measure.
    const withSwatches = [`/projects/${projectId}`, `/projects/${projectId}/backlog`, `/projects/${projectId}/board`, `/projects/${projectId}/epics`, `/cards/${prefix}-2`]
    for (const path of [
      '/',
      `/projects/${projectId}`,
      `/projects/${projectId}/backlog`,
      `/projects/${projectId}/board`,
      `/projects/${projectId}/epics`,
      `/projects/${projectId}/settings`,
      `/cards/${prefix}-2`,
      '/projects/new',
      '/account',
      '/account/tokens',
      '/no-such-page'
    ]) {
      await page.goto(url(path), { waitUntil: 'hydration' })
      if (withSwatches.includes(path)) {
        await expect.poll(() => page.locator('[style*="--swatch-"]').count(), { message: path }).toBeGreaterThan(0)
      }
      found[path] = await violations(page)
      swatches[path] = await swatchContrast(page)
    }
    expect(found).toEqual(Object.fromEntries(Object.keys(found).map(path => [path, []])))
    expect(Object.values(swatches).flatMap(({ low }) => low)).toEqual([])

    // Backlog sections sit right under the page's h1.
    await page.goto(url(`/projects/${projectId}/backlog`), { waitUntil: 'hydration' })
    expect(await page.locator('main').getByRole('heading', { level: 2, name: 'Ready', exact: true }).count()).toBeGreaterThan(0)
  })

  test('closing a modal or menu with Escape puts focus back on what opened it', { timeout: 120_000 }, async () => {
    const { page, projectId } = await seedProject()
    const triggers: [string, string][] = [
      [`/projects/${projectId}/backlog`, 'button:has-text("New issue")'],
      [`/projects/${projectId}/backlog`, 'button[aria-label="Actions for Ready"]'],
      [`/projects/${projectId}/backlog`, 'button[data-add-section]'],
      [`/projects/${projectId}/backlog`, `button[aria-label$="change the status of ${prefix}-2"]`],
      [`/projects/${projectId}/backlog`, 'button[aria-label^="Search or jump"]'],
      [`/projects/${projectId}/backlog`, 'button[data-account-menu]'],
      [`/projects/${projectId}/epics`, 'button:has-text("New epic")'],
      [`/cards/${prefix}-2`, `button[aria-label="Delete ${prefix}-2"]`],
      [`/cards/${prefix}-2`, `button[aria-label="Move ${prefix}-2"]`],
      [`/cards/${prefix}-2`, 'button[data-epic-trigger]'],
      [`/cards/${prefix}-2`, `button[aria-label$="change the backlog section of ${prefix}-2"]`],
      [`/cards/${prefix}-2`, `button[aria-label="More actions for ${prefix}-3"]`],
      ['/account/tokens', 'button:has-text("New token")']
    ]
    for (const [path, selector] of triggers) {
      if (new URL(page.url()).pathname !== path) await page.goto(url(path), { waitUntil: 'hydration' })
      const trigger = page.locator(selector)
      const focused = () => trigger.evaluate(el => el === document.activeElement)
      await expect.poll(() => trigger.isEnabled(), { message: selector }).toBe(true)
      await trigger.focus()
      await page.keyboard.press('Enter')
      // Focus moves into the modal or menu once it is open.
      await expect.poll(focused, { message: `${selector} opens` }).toBe(false)
      await page.keyboard.press('Escape')
      await expect.poll(focused, { message: `${selector} gets focus back` }).toBe(true)
    }
  })
})
