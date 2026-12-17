import { eq } from 'drizzle-orm'
import { describe, expect, test } from 'vitest'

import { card } from '~~/server/database/schema/card'
import { cardComment, cardCommentVersion } from '~~/server/database/schema/comment'
import { setupE2e } from '~~/test/e2e'
import { type CreatedRows, database, registerCleanup } from '~~/test/e2e-cleanup'
import { seedCardPage } from '~~/test/helpers/card-page'
import { uniquePrefix } from '~~/test/helpers/prefix'

const prefix = uniquePrefix()

let created: CreatedRows = {}
registerCleanup(() => {
  const rows = created
  created = {}
  return rows
})

async function seed() {
  const seeded = await seedCardPage((rows) => {
    created = rows
  }, { prefix })
  const [issue] = await database.insert(card).values({ projectId: seeded.projectId, number: 1, rank: 1, title: 'Add emoji' }).returning()
  return { ...seeded, cardId: issue!.id }
}

const latestBodies = async (cardId: string) => {
  const rows = await database.select({ body: cardCommentVersion.body }).from(cardCommentVersion)
    .innerJoin(cardComment, eq(cardComment.id, cardCommentVersion.commentId))
    .where(eq(cardComment.cardId, cardId))
  return rows.map(row => row.body)
}

describe('emoji in the editor', async () => {
  await setupE2e()

  test('inserts emoji with the : menu, a typed shortcode and the toolbar picker, and saves Unicode', { timeout: 60_000 }, async () => {
    const { page, cardId } = await seed()
    await page.goto(new URL(`/cards/${prefix}-1`, page.url()).href, { waitUntil: 'hydration' })
    const section = page.locator('[data-card-comments]')
    await section.getByRole('button', { name: 'Comments' }).click()
    const input = section.getByRole('textbox', { name: 'Add a comment' })

    // Shortcodes that start with the typed text come before keyword matches: ❤️‍🔥 (`heart_on_fire`) only has `fire` as a keyword.
    await input.fill('')
    await input.pressSequentially(':fir')
    const firstOption = page.getByRole('listbox').getByRole('option').first()
    await expect.poll(() => firstOption.innerText()).toContain('🔥')
    const topThree = await page.getByRole('listbox').getByRole('option').evaluateAll(
      options => options.slice(0, 3).map(option => option.textContent)
    )
    expect(topThree.join(' ')).not.toContain('❤')
    await input.press('Escape')

    // The menu opens after a space, not inside a word or a URL.
    await input.fill('Done ')
    await input.pressSequentially(':tad')
    const menu = page.getByRole('listbox')
    await expect.poll(() => menu.getByRole('option').count()).toBeGreaterThan(0)
    expect(await menu.getByRole('option').first().innerText()).toContain('🎉')
    await input.press('Enter')
    await expect.poll(() => menu.count()).toBe(0)
    expect(await input.innerText()).toBe('Done 🎉')

    // A full shortcode converts when the closing colon is typed.
    await input.pressSequentially(' :rocket:')
    await expect.poll(() => input.innerText()).toBe('Done 🎉 🚀')

    // No menu inside a word: `x:tad` would match 🎉 if it opened.
    await input.pressSequentially(' x:tad')
    await expect.poll(() => input.innerText()).toBe('Done 🎉 🚀 x:tad')
    expect(await menu.count()).toBe(0)

    // The toolbar button opens the reactions' picker; Esc closes it.
    const button = section.getByRole('button', { name: 'Emoji' })
    await button.click()
    const search = page.locator('[data-emoji-search]')
    await expect.poll(() => search.isVisible()).toBe(true)
    await search.press('Escape')
    await expect.poll(() => search.count()).toBe(0)
    await button.click()
    await search.fill('thumbs up')
    await search.press('Enter')
    await expect.poll(() => search.count()).toBe(0)
    await expect.poll(() => input.innerText()).toContain('👍')

    await input.press('Control+Enter')
    await expect.poll(() => latestBodies(cardId)).toEqual(['Done 🎉 🚀 x:tad👍'])
    expect(await section.locator('[data-comment-body]').innerText()).toContain('🎉 🚀')
  })
})
