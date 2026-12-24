import { randomUUID } from 'node:crypto'

import { eq } from 'drizzle-orm'
import { afterEach, describe, expect, test } from 'vitest'

import { user } from '~~/server/database/schema/auth'
import { card } from '~~/server/database/schema/card'
import { cardComment, cardCommentVersion } from '~~/server/database/schema/comment'
import { projectMember } from '~~/server/database/schema/project-member'
import { setupE2e } from '~~/test/e2e'
import { type CreatedRows, database, registerCleanup } from '~~/test/e2e-cleanup'
import { seedCardPage } from '~~/test/helpers/card-page'
import { uniquePrefix } from '~~/test/helpers/prefix'

const prefix = uniquePrefix()

let created: CreatedRows = {}
const extra: string[] = []
registerCleanup(() => {
  const rows = created
  created = {}
  return rows
})
// The other people are not tracked accounts: remove them by hand. Their memberships go with them.
afterEach(async () => {
  for (const id of extra.splice(0)) await database.delete(user).where(eq(user.id, id))
})

async function person(name: string) {
  const id = randomUUID()
  await database.insert(user).values({ id, name, email: `${id}@example.com` })
  extra.push(id)
  return id
}

async function seed(description: (ids: { mila: string, gone: string, me: string }) => string = () => '') {
  const seeded = await seedCardPage((rows) => {
    created = { ...created, ...rows }
  }, { prefix })
  const mila = await person('Mila Bakker')
  const gone = await person('Joris Gone')
  await database.insert(projectMember).values({ projectId: seeded.projectId, userId: mila, role: 'viewer' })
  const [issue] = await database.insert(card).values({
    projectId: seeded.projectId, number: 1, rank: 1, title: 'Mention people', description: description({ mila, gone, me: created.userId! })
  }).returning()
  await seeded.page.goto(new URL(`/cards/${prefix}-1`, seeded.page.url()).href, { waitUntil: 'hydration' })
  return { ...seeded, mila, cardId: issue!.id }
}

const latestBodies = async (cardId: string) => {
  const rows = await database.select({ body: cardCommentVersion.body }).from(cardCommentVersion)
    .innerJoin(cardComment, eq(cardComment.id, cardCommentVersion.commentId))
    .where(eq(cardComment.cardId, cardId))
  return rows.map(row => row.body)
}

describe('mentions', async () => {
  await setupE2e()

  test('mentions a member from the comment box with @ and the keyboard', { timeout: 60_000 }, async () => {
    const { page, cardId, mila } = await seed()
    const section = page.locator('[data-card-comments]')
    await section.getByRole('button', { name: 'Comments' }).click()
    const input = section.getByRole('textbox', { name: 'Add a comment' })
    const options = page.getByRole('listbox', { name: 'Project members' }).getByRole('option')
    const popover = page.locator('[data-mention-popover]')

    // Everyone in the project, Viewers too; not people outside it.
    await input.fill('Ask ')
    await input.pressSequentially('@')
    await expect.poll(() => options.count()).toBe(2)
    expect(await options.nth(0).innerText()).toMatch(/Project Owner\s*\(you\)\s*Owner/)
    expect(await options.nth(1).innerText()).toMatch(/Mila Bakker\s*Viewer/)
    expect(await input.getAttribute('aria-activedescendant')).toBe(await options.nth(0).getAttribute('id'))

    // The query can hold a space. ↵ inserts the mention, and typing goes on after it.
    await input.pressSequentially('mila b')
    await expect.poll(() => options.count()).toBe(1)
    expect(await options.locator('mark').innerText()).toBe('Mila B')
    await input.press('Enter')
    await expect.poll(() => popover.count()).toBe(0)
    await expect.poll(() => input.locator('.mention').innerText()).toBe('@Mila Bakker')
    await input.pressSequentially(', please.')

    // Nobody matches: the picker says so, and goes away when the text continues.
    await input.pressSequentially(' @joris')
    await expect.poll(() => popover.innerText()).toContain('No project member matches “joris”')
    expect(await popover.innerText()).toContain('Only members can be mentioned')
    await input.pressSequentially(' too')
    await expect.poll(() => popover.count()).toBe(0)

    await input.press('Control+Enter')
    await expect.poll(() => latestBodies(cardId)).toEqual([`Ask [@Mila Bakker](/people/${mila}), please. @joris too`])
    const chip = section.locator('[data-comment-body] a.mention')
    await expect.poll(() => chip.count()).toBe(1)
    expect(await chip.innerText()).toBe('@Mila Bakker')
  })

  test('Esc closes only the picker, and the toolbar button opens it', { timeout: 60_000 }, async () => {
    const { page } = await seed(({ mila }) => `Ask [@Mila Bakker](/people/${mila})`)
    await page.locator('[data-description-edit]').click()
    const editor = page.locator('.ProseMirror').first()
    // An existing mention is one unit: Backspace removes it whole.
    await expect.poll(() => editor.locator('.mention').count()).toBe(1)
    await editor.press('Control+End')
    // The editor hears about the moved cursor in its own time.
    await expect.poll(() => editor.evaluate(element => (element as unknown as { editor: { state: { selection: { head: number } } } }).editor.state.selection.head)).toBe(6)
    await editor.press('Backspace')
    await expect.poll(() => editor.locator('.mention').count()).toBe(0)

    const popover = page.locator('[data-mention-popover]')
    // On a slow device the editor takes focus back only after the picker opened. That must not close it.
    const devtools = await page.context().newCDPSession(page)
    await devtools.send('Emulation.setCPUThrottlingRate', { rate: 10 })
    await page.getByRole('button', { name: 'Mention someone' }).first().click()
    await expect.poll(() => popover.count()).toBe(1)
    await expect.poll(() => editor.evaluate(element => element === document.activeElement)).toBe(true)
    await devtools.send('Emulation.setCPUThrottlingRate', { rate: 1 })
    await editor.press('ArrowDown')
    await expect.poll(() => popover.getByRole('option').nth(1).getAttribute('aria-selected'), { timeout: 3000 }).toBe('true')
    await editor.press('Escape')
    await expect.poll(() => popover.count()).toBe(0)
    expect(await editor.isVisible()).toBe(true)
    expect(await editor.innerText()).toContain('Ask @')

    // In a comment's edit box, a first Esc closes the picker and keeps editing; a second one cancels the edit.
    const section = page.locator('[data-card-comments]')
    await section.getByRole('button', { name: 'Comments' }).click()
    const input = section.getByRole('textbox', { name: 'Add a comment' })
    await input.fill('Ask ')
    await input.press('Control+Enter')
    await section.getByRole('button', { name: 'Edit comment by Project Owner' }).click()
    const edit = section.getByRole('textbox', { name: 'Edit comment' })
    await edit.press('End')
    await edit.pressSequentially(' @mil')
    await expect.poll(() => popover.getByRole('option').count()).toBe(1)
    await edit.press('Escape')
    await expect.poll(() => popover.count()).toBe(0)
    expect(await edit.isVisible()).toBe(true)
    await edit.press('Escape')
    await expect.poll(() => edit.count()).toBe(0)
  })

  test('no @ or # picker inside code, typed or from the toolbar', { timeout: 60_000 }, async () => {
    const { page } = await seed(() => 'Plain\n\n`inline code`\n\n```\nblock code\n```')
    await page.locator('[data-description-edit]').click()
    const editor = page.locator('.ProseMirror').first()
    const mentions = page.locator('[data-mention-popover]')
    const links = page.locator('[data-link-popover]')
    const buttons = ['Mention someone', 'Link'].map(name => page.getByRole('button', { name, exact: true }).first())
    const enabled = () => Promise.all(buttons.map(button => button.isEnabled()))
    // The cursor goes right after `text`, through the editor, so no click position decides where it lands.
    const cursorAfter = (text: string) => editor.evaluate((element, text) => {
      const { editor } = element as unknown as { editor: {
        state: { doc: { descendants: (visit: (node: { text?: string }, position: number) => void) => void } }
        commands: { focus: (position: number) => void }
      } }
      editor.state.doc.descendants((node, position) => {
        const at = node.text?.indexOf(text) ?? -1
        if (at >= 0) editor.commands.focus(position + at + text.length)
      })
    }, text)

    for (const text of ['inline', 'block']) {
      await cursorAfter(text)
      await expect.poll(enabled).toEqual([false, false])
      for (const trigger of ['@', '#']) {
        await editor.pressSequentially(` ${trigger}`)
        await expect.poll(() => editor.innerText()).toContain(trigger)
        // Longer than a picker takes to open: the people are loaded with a delayed request.
        await page.waitForTimeout(700)
        expect(await mentions.count() + await links.count()).toBe(0)
      }
    }

    // The same keys in ordinary text open both.
    await cursorAfter('Plain')
    await expect.poll(enabled).toEqual([true, true])
    await editor.pressSequentially(' @')
    await expect.poll(() => mentions.count()).toBe(1)
    await editor.press('Escape')
    await editor.pressSequentially(' #')
    await expect.poll(() => links.count()).toBe(1)
  })

  test('shows who a mention names now, and opens their page', { timeout: 60_000 }, async () => {
    const { page, projectId, mila } = await seed(({ mila, gone, me }) =>
      `[@Old name](/people/${mila}) [@Joris](/people/${gone}) [@Me](/people/${me})`)
    const description = page.locator('[data-card-description]').first()
    const chip = description.locator(`a[data-mention="${mila}"]`)
    await expect.poll(() => chip.count()).toBe(1)
    expect(await chip.innerText()).toBe('@Mila Bakker')
    expect(await description.locator('a.mention-you').getAttribute('href')).toBe('/account')

    // Someone outside the project: the stored name, never the current one, and no link.
    const gone = description.locator('.mention-gone')
    expect(await gone.innerText()).toBe('@Joris')
    expect(await gone.getAttribute('title')).toBe('Not a member of this project')
    expect(await description.locator('a').count()).toBe(2)

    await chip.click()
    await expect.poll(() => new URL(page.url()).pathname + new URL(page.url()).search).toBe(`/projects/${projectId}/settings?tab=members`)
  })
})
