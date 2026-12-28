import { asc, eq } from 'drizzle-orm'
import type { BrowserContextOptions } from 'playwright-core'
import { describe, expect, test } from 'vitest'

import { card } from '~~/server/database/schema/card'
import { cardReminder } from '~~/server/database/schema/card-reminder'
import { customField } from '~~/server/database/schema/custom-field'
import { setupE2e } from '~~/test/e2e'
import { type CreatedRows, database, registerCleanup } from '~~/test/e2e-cleanup'
import { seedCardPage } from '~~/test/helpers/card-page'
import { reloadPage, waitForIdle } from '~~/test/helpers/page'
import { uniquePrefix } from '~~/test/helpers/prefix'

let created: CreatedRows = {}

registerCleanup(() => {
  const rows = created
  created = {}
  return rows
})

const zone = 'Europe/Amsterdam'

describe('reminders on a card', async () => {
  await setupE2e()

  async function openCard(context: BrowserContextOptions = {}, live = true) {
    const prefix = uniquePrefix()
    const { page, projectId } = await seedCardPage((rows) => {
      created = rows
    }, { prefix, context: { timezoneId: zone, ...context } })
    const [inserted] = await database.insert(card).values({ projectId, number: 1, rank: 1, title: 'Remind me', dueDate: '2099-03-10' }).returning({ id: card.id })
    const [field] = await database.insert(customField).values({ projectId, name: 'Interview date', type: 'date', position: 1 }).returning({ id: customField.id })
    // Without live updates, what shows after a change is what the section itself read back.
    if (!live) await page.route('**/api/v1/live', route => route.abort())
    await page.goto(new URL(`/cards/${prefix}-1`, page.url()).href, { waitUntil: 'hydration' })
    await waitForIdle(page)
    const section = page.locator('[data-card-reminders]')
    const stored = () => database.select().from(cardReminder).orderBy(asc(cardReminder.createdAt))
      .then(rows => rows.filter(row => row.cardId === inserted!.id))
    return { page, cardId: inserted!.id, section, rows: section.locator('[data-reminder]'), stored, fieldId: field!.id }
  }

  async function add(page: Awaited<ReturnType<typeof openCard>>['page'], note: string, date = '2099-01-05') {
    const section = page.locator('[data-card-reminders]')
    await section.getByRole('button', { name: 'Add reminder' }).click()
    await section.getByLabel('Date', { exact: true }).fill(date)
    await section.getByLabel('Note (optional)').fill(note)
    await section.getByRole('button', { name: 'Save reminder' }).click()
    await waitForIdle(page)
  }

  test('adds, edits, snoozes, completes and deletes a reminder', async () => {
    const { page, section, rows, stored } = await openCard({}, false)
    expect(await section.innerText()).toContain('No assignee, so these go to whoever created the card.')
    expect(await section.innerText()).toContain('No reminders. Add one to see it on Today when it is due.')

    await add(page, 'Order cake')
    expect(await rows.count()).toBe(1)
    expect(await rows.first().innerText()).toContain('Mon, Jan 5, 2099')
    // 09:00 on the viewer's clock.
    expect((await stored())[0]!.dueAt!.toISOString()).toBe('2099-01-05T08:00:00.000Z')

    await section.getByRole('button', { name: 'Edit Order cake' }).click()
    await section.getByLabel('Note (optional)').fill('Order two cakes')
    await section.getByLabel('Repeat').selectOption('weekly')
    await section.getByRole('button', { name: 'Save reminder' }).click()
    await waitForIdle(page)
    expect(await rows.first().innerText()).toContain('Order two cakes')
    expect(await rows.first().innerText()).toContain('Weekly')

    await section.getByRole('button', { name: 'Snooze Order two cakes' }).click()
    await page.getByRole('menuitem', { name: 'Pick date and time…' }).click()
    const picker = section.locator('form')
    await picker.getByLabel('Date', { exact: true }).fill('2099-01-07')
    await picker.getByLabel('Time').fill('14:30')
    await picker.getByRole('button', { name: 'Snooze' }).click()
    await waitForIdle(page)
    expect(await rows.first().innerText()).toContain('Jan 7, 2099')
    expect((await stored())[0]!.slotAt!.toISOString()).toBe('2099-01-05T08:00:00.000Z')

    await section.getByRole('button', { name: 'Complete Order two cakes' }).click()
    await waitForIdle(page)
    // It repeats, so it moves to the week after its scheduled time.
    expect(await rows.first().innerText()).toContain('Jan 12, 2099')

    await section.getByRole('button', { name: 'Delete Order two cakes' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await dialog.waitFor({ state: 'hidden' })
    expect(await stored()).toHaveLength(1)
    await section.getByRole('button', { name: 'Delete Order two cakes' }).click()
    await dialog.getByRole('button', { name: 'Delete reminder' }).click()
    await waitForIdle(page)
    await expect.poll(() => rows.count()).toBe(0)
    expect(await stored()).toHaveLength(0)
  })

  test('follows a date field, offering only edit and delete while it is empty', async () => {
    const { page, section, rows, stored, fieldId } = await openCard()
    await section.getByRole('button', { name: 'Add reminder' }).click()
    await section.getByRole('button', { name: 'Relative to a date' }).click()
    expect(await section.getByLabel('Repeat').count()).toBe(0)
    await section.getByLabel('Days').fill('2')
    await section.getByRole('button', { name: 'Save reminder' }).click()
    await waitForIdle(page)
    expect(await rows.first().innerText()).toContain('2 days before due date')
    expect(await rows.first().innerText()).toContain('Mar 8, 2099')

    await section.getByRole('button', { name: 'Edit 2 days before due date' }).click()
    await section.getByLabel('Date field').selectOption(fieldId)
    await section.getByLabel('Days').fill('1')
    await section.getByRole('button', { name: 'Save reminder' }).click()
    await waitForIdle(page)
    expect((await stored())[0]).toMatchObject({ dateFieldId: fieldId, offsetDays: -1, dueAt: null })
    const row = rows.first()
    expect(await row.innerText()).toContain('Waiting for a date')
    expect(await row.innerText()).toContain('Lapsed')
    expect(await row.innerText()).toContain('1 day before Interview date, which is empty')
    expect(await row.getByRole('button', { name: /^(Complete|Snooze)/ }).count()).toBe(0)
    expect(await row.getByRole('button', { name: /^(Edit|Delete)/ }).count()).toBe(2)
  })

  test('an archived card lists them without any way to change them', async () => {
    const { page, cardId, section, rows } = await openCard()
    await add(page, 'Order cake')
    await database.update(card).set({ archivedAt: new Date() }).where(eq(card.id, cardId))
    await reloadPage(page)
    await expect.poll(() => rows.count()).toBe(1)
    expect(await section.getByRole('button').count()).toBe(0)
  })

  test('a phone lists them with Done, Snooze and a menu', async () => {
    const { page, section, rows } = await openCard({ viewport: { width: 390, height: 844 } })
    await add(page, 'Call back', '2020-01-06')
    expect(await section.getByRole('table').count()).toBe(0)
    expect(await rows.first().innerText()).toContain('Overdue')
    await section.getByRole('button', { name: 'More for Call back: edit, delete' }).click()
    await page.getByRole('menuitem', { name: 'Edit' }).click()
    expect(await section.getByLabel('Note (optional)').inputValue()).toBe('Call back')
    await section.getByRole('button', { name: 'Cancel' }).click()
    await section.getByRole('button', { name: 'Done Call back' }).click()
    await waitForIdle(page)
    await expect.poll(() => rows.count()).toBe(0)
  })
})
