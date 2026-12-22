import { randomUUID } from 'node:crypto'

import { eq } from 'drizzle-orm'
import { afterEach, describe, expect, test } from 'vitest'

import { user } from '~~/server/database/schema/auth'
import { card } from '~~/server/database/schema/card'
import { cardComment, cardCommentVersion } from '~~/server/database/schema/comment'
import { project } from '~~/server/database/schema/project'
import { section } from '~~/server/database/schema/section'
import { createDefaultSections } from '~~/server/services/projects/sections'
import { setupE2e } from '~~/test/e2e'
import { type CreatedRows, database, registerCleanup } from '~~/test/e2e-cleanup'
import { seedCardPage } from '~~/test/helpers/card-page'
import { statusIdOf } from '~~/test/helpers/status'
import { uniquePrefix } from '~~/test/helpers/prefix'
import { syncProjectOwners } from '~~/test/helpers/project-owners'

const prefix = uniquePrefix()
const foreignPrefix = uniquePrefix()

let created: CreatedRows = {}
let foreign: { userId: string, projectId: string } | undefined

registerCleanup(() => {
  const rows = created
  created = {}
  return rows
})

// The other owner is not a tracked account: remove their project by hand.
afterEach(async () => {
  if (!foreign) return
  const { userId, projectId } = foreign
  foreign = undefined
  await database.delete(card).where(eq(card.projectId, projectId))
  await database.delete(section).where(eq(section.projectId, projectId))
  await database.delete(project).where(eq(project.id, projectId))
  await database.delete(user).where(eq(user.id, userId))
})

async function seed(description: string) {
  const seeded = await seedCardPage((rows) => {
    created = rows
  }, { prefix })
  const [epic] = await database.insert(card).values({ projectId: seeded.projectId, number: 3, rank: 3, type: 'epic', title: 'Project epics' }).returning()
  const [issue] = await database.insert(card).values([
    { projectId: seeded.projectId, number: 1, rank: 1, title: 'Filter the plan first', description },
    { projectId: seeded.projectId, number: 2, rank: 2, title: 'Filter the backlog by epic', statusId: await statusIdOf(database, seeded.projectId, 'in_progress'), epicId: epic!.id }
  ]).returning()
  await database.insert(card).values([
    { projectId: seeded.projectId, number: 4, rank: 4, type: 'task', parentCardId: issue!.id, title: 'Draft', statusId: await statusIdOf(database, seeded.projectId, 'done') }
  ])
  return { ...seeded, cardId: issue!.id }
}

async function seedForeignCard() {
  const userId = randomUUID()
  await database.insert(user).values({ id: userId, name: 'Someone else', email: `${userId}@example.com` })
  const [other] = await database.insert(project).values({ ownerId: userId, name: 'Secret', prefix: foreignPrefix }).returning()
  await syncProjectOwners(database)
  foreign = { userId, projectId: other!.id }
  await createDefaultSections(database, other!.id)
  await database.insert(card).values({ projectId: other!.id, number: 1, rank: 1, title: 'Secret plans' })
}

const latestBody = async (cardId: string) => {
  const rows = await database.select({ body: cardCommentVersion.body }).from(cardCommentVersion)
    .innerJoin(cardComment, eq(cardComment.id, cardCommentVersion.commentId))
    .where(eq(cardComment.cardId, cardId))
  return rows.map(row => row.body)
}

describe('card links', async () => {
  await setupE2e()

  test('renders card links as references, hides unavailable cards and opens the card', { timeout: 60_000 }, async () => {
    await seedForeignCard()
    const { page, projectId } = await seed([
      `Builds on [${prefix}-2](/cards/${prefix}-2) and [the epic](/cards/${prefix}-3).`,
      `Replaces [${prefix}-99](/cards/${prefix}-99) and [${foreignPrefix}-1](/cards/${foreignPrefix}-1).`
    ].join('\n\n'))
    const lookups: string[] = []
    page.on('request', (request) => {
      if (request.url().includes('/api/v1/card-references')) lookups.push(request.url())
    })
    await page.goto(new URL(`/cards/${prefix}-1`, page.url()).href, { waitUntil: 'hydration' })
    const description = page.locator('[data-card-description]')

    // One request resolves every link of the page.
    const chip = description.locator(`a.card-ref[data-card-ref="${prefix}-2"]`)
    await expect.poll(() => chip.count()).toBe(1)
    expect(lookups).toHaveLength(1)
    expect(await chip.textContent()).toBe(`${prefix}-2Filter the backlog by epicIn progress`)
    expect(await chip.locator('.card-ref-icon').getAttribute('aria-label')).toBe('Issue')
    const custom = description.locator(`a.card-link[data-card-ref="${prefix}-3"]`)
    expect(await custom.textContent()).toBe(`the epic (epic ${prefix}-3)To do`)

    // A deleted card and another owner's card show only their struck-through key, never a title.
    expect(await description.locator(`[data-card-ref-gone="${prefix}-99"] s`).innerText()).toBe(`${prefix}-99`)
    expect(await description.locator(`[data-card-ref-gone="${foreignPrefix}-1"] s`).innerText()).toBe(`${foreignPrefix}-1`)
    expect(await description.innerText()).not.toContain('Secret plans')
    expect(await description.locator(`a[href="/cards/${foreignPrefix}-1"]`).count()).toBe(0)

    // Hover shows the card's epic and task progress.
    await chip.hover()
    const preview = page.locator('[data-card-preview]')
    await expect.poll(() => preview.isVisible()).toBe(true)
    expect(await preview.innerText()).toContain('Filter the backlog by epic')
    expect(await preview.innerText()).toContain('Project epics')
    await page.mouse.move(0, 0)
    await expect.poll(() => preview.count()).toBe(0)

    // On the card page a link opens the card page; on the backlog it opens the side panel.
    await chip.click()
    await expect.poll(() => new URL(page.url()).pathname).toBe(`/cards/${prefix}-2`)
    await expect.poll(() => page.getByRole('heading', { name: 'Filter the backlog by epic' }).isVisible()).toBe(true)

    await page.goto(new URL(`/projects/${projectId}/backlog?card=${prefix}-1`, page.url()).href, { waitUntil: 'hydration' })
    const panelChip = page.locator(`[data-card-description] a.card-ref[data-card-ref="${prefix}-2"]`)
    await expect.poll(() => panelChip.count()).toBe(1)
    await panelChip.click()
    await expect.poll(() => new URL(page.url()).searchParams.get('card')).toBe(`${prefix}-2`)
    expect(new URL(page.url()).pathname).toBe(`/projects/${projectId}/backlog`)
  })

  test('links a card from the comment box with # and the keyboard', { timeout: 60_000 }, async () => {
    const { page, cardId } = await seed('')
    await page.goto(new URL(`/cards/${prefix}-1`, page.url()).href, { waitUntil: 'hydration' })
    const section = page.locator('[data-card-comments]')
    await section.getByRole('button', { name: 'Comments' }).click()
    const input = section.getByRole('textbox', { name: 'Add a comment' })
    await input.fill('Follow-up: ')
    await input.pressSequentially('#filter')

    // Focus stays in the editor, which points at the active match; the card being edited is left out.
    const listbox = page.getByRole('listbox', { name: 'Link targets' })
    await expect.poll(() => listbox.getByRole('option').count()).toBe(1)
    expect(await listbox.getByRole('option').innerText()).toContain('Filter the backlog by epic')
    expect(await input.evaluate(element => element === document.activeElement)).toBe(true)
    expect(await input.getAttribute('aria-activedescendant')).toBe(await listbox.getByRole('option').getAttribute('id'))
    expect(await page.locator('[data-link-search]').inputValue()).toBe('filter')

    await input.press('Enter')
    await expect.poll(() => listbox.count()).toBe(0)
    expect(await input.getAttribute('aria-expanded')).toBeNull()
    // The editor already shows the chip the comment will show; the Markdown keeps only the key.
    const editorChip = input.locator('a:has(> .card-ref-key)')
    await expect.poll(() => editorChip.locator('.card-ref-title').count()).toBe(1)
    expect(await editorChip.textContent()).toBe(`${prefix}-2Filter the backlog by epicIn progress`)
    // The type icon is the icon set's filled icon, drawn by its CSS.
    const iconMask = (chip: typeof editorChip) => chip.locator('.card-ref-icon').evaluate(icon => getComputedStyle(icon).maskImage)
    await expect.poll(() => iconMask(editorChip)).toContain('url(')
    await input.pressSequentially('next')
    await input.press('Control+Enter')

    await expect.poll(() => latestBody(cardId)).toEqual([`Follow-up: [${prefix}-2](/cards/${prefix}-2)next`])
    const chip = section.locator(`[data-comment-body] a.card-ref[data-card-ref="${prefix}-2"]`)
    await expect.poll(() => chip.count()).toBe(1)
    expect(await chip.innerText()).toContain('Filter the backlog by epic')
    await expect.poll(() => iconMask(chip)).toContain('url(')

    // The comments list clips its content; the hover card sits above it, whole.
    const preview = page.locator('[data-card-preview]')
    // Hovering scrolls the chip into view, and scrolling hides the hover card: hover until it stays.
    await expect.poll(async () => {
      await page.mouse.move(0, 0)
      await chip.hover()
      return preview.isVisible()
    }).toBe(true)
    expect(await preview.evaluate((element) => {
      // elementFromPoint skips elements the pointer passes through.
      element.style.pointerEvents = 'auto'
      const box = element.getBoundingClientRect()
      return [[box.left + 4, box.top + 4], [box.right - 4, box.bottom - 4]]
        .every(([x, y]) => element.contains(document.elementFromPoint(x!, y!)))
    })).toBe(true)
    await page.mouse.move(0, 0)
    await expect.poll(() => preview.count()).toBe(0)

    // In the edit box, Esc closes the picker and keeps editing; a second Esc cancels the edit.
    await section.getByRole('button', { name: 'Edit comment by Project Owner' }).click()
    const editor = section.getByRole('textbox', { name: 'Edit comment' })
    await editor.press('End')
    await editor.pressSequentially(' #fil')
    await expect.poll(() => listbox.getByRole('option').count()).toBe(1)
    await editor.press('Escape')
    await expect.poll(() => listbox.count()).toBe(0)
    expect(await editor.isVisible()).toBe(true)
    await editor.press('Escape')
    await expect.poll(() => editor.count()).toBe(0)
  })

  test('Tab from the # picker gives a web link its text', { timeout: 60_000 }, async () => {
    const { page, cardId } = await seed('')
    await page.goto(new URL(`/cards/${prefix}-1`, page.url()).href, { waitUntil: 'hydration' })
    const section = page.locator('[data-card-comments]')
    await section.getByRole('button', { name: 'Comments' }).click()
    const input = section.getByRole('textbox', { name: 'Add a comment' })
    await input.fill('Read ')
    await input.pressSequentially('#https://example.com/spec')
    const option = page.getByRole('listbox', { name: 'Link targets' }).getByRole('option')
    await expect.poll(() => option.innerText()).toContain('https://example.com/spec')

    await input.press('Tab')
    const text = page.locator('[data-link-text]')
    expect(await text.evaluate(element => element === document.activeElement)).toBe(true)
    await text.pressSequentially('the spec')
    await text.press('Enter')
    await expect.poll(() => option.count()).toBe(0)
    await input.press('Control+Enter')

    await expect.poll(() => latestBody(cardId)).toEqual(['Read [the spec](https://example.com/spec)'])
  })

  test('the Link button inserts, edits and removes a web link', { timeout: 60_000 }, async () => {
    const { page, cardId } = await seed('')
    await page.goto(new URL(`/cards/${prefix}-1`, page.url()).href, { waitUntil: 'hydration' })
    const section = page.locator('[data-card-comments]')
    await section.getByRole('button', { name: 'Comments' }).click()
    const input = section.getByRole('textbox', { name: 'Add a comment' })
    await input.fill('See ')

    await section.getByRole('button', { name: 'Link' }).click()
    const search = page.locator('[data-link-search]')
    await expect.poll(() => search.evaluate(element => element === document.activeElement)).toBe(true)
    await search.fill('https://example.com/spec')
    await page.locator('[data-link-text]').fill('the spec')
    expect(await page.getByRole('option').innerText()).toBe('Link to https://example.com/spec')
    await search.press('Enter')
    await expect.poll(() => page.locator('[data-link-popover]').count()).toBe(0)

    // In the link, the button edits it: a card replaces the URL, keeping the text.
    await input.locator('a').click()
    await section.getByRole('button', { name: 'Link' }).click()
    expect(await page.getByRole('dialog', { name: 'Edit link' }).isVisible()).toBe(true)
    expect(await search.inputValue()).toBe('https://example.com/spec')
    expect(await page.locator('[data-link-text]').inputValue()).toBe('the spec')
    await search.fill(`${prefix}-2`)
    await expect.poll(() => page.getByRole('option').first().innerText()).toContain('Filter the backlog by epic')
    await search.press('Enter')
    await input.press('Control+Enter')
    await expect.poll(() => latestBody(cardId)).toEqual([`See [the spec](/cards/${prefix}-2)`])

    // Remove link keeps the text.
    await section.getByRole('textbox', { name: 'Add a comment' }).fill('Read ')
    await section.getByRole('button', { name: 'Link' }).click()
    await search.fill('www.example.com')
    await search.press('Enter')
    await input.locator('a').click()
    await section.getByRole('button', { name: 'Link' }).click()
    await page.locator('[data-link-remove]').click()
    expect(await input.locator('a').count()).toBe(0)
    expect(await input.innerText()).toBe('Read https://www.example.com')
  })
})
