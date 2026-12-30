import { readFile } from 'node:fs/promises'
import { eq } from 'drizzle-orm'
import { describe, expect, test } from 'vitest'

import { card } from '~~/server/database/schema/card'
import { projectMember } from '~~/server/database/schema/project-member'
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

const notes = { name: 'cover letter.txt', mimeType: 'text/plain', buffer: Buffer.from('Dear confetti') }

describe('files on a card', async () => {
  await setupE2e()

  async function openCard() {
    const prefix = uniquePrefix()
    const { page, projectId } = await seedCardPage((rows) => {
      created = rows
    }, { prefix })
    await database.insert(card).values({ projectId, number: 1, rank: 1, title: 'Apply' })
    await page.goto(new URL(`/cards/${prefix}-1`, page.url()).href, { waitUntil: 'hydration' })
    await waitForIdle(page)
    const section = page.getByRole('region', { name: 'Attachments' })
    return { page, projectId, section, input: section.locator('input[type="file"]'), rows: section.getByRole('listitem') }
  }

  test('uploads, downloads and deletes a file', async () => {
    const { page, section, input, rows } = await openCard()
    await expect.poll(() => section.innerText()).toContain('No attachments. Drop files here or upload them.')
    const line = (text: string) => page.locator('[data-activity-entry]', { hasText: text })

    await input.setInputFiles(notes)
    await expect.poll(() => section.getByRole('link', { name: notes.name, exact: true }).count()).toBe(1)
    await expect.poll(() => rows.innerText()).toContain('13 byte · Project Owner')
    await expect.poll(() => line(`attached ${notes.name}`).count()).toBe(1)

    const downloading = page.waitForEvent('download')
    await section.getByRole('link', { name: `Download ${notes.name}` }).click()
    const download = await downloading
    expect(download.suggestedFilename()).toBe(notes.name)
    expect(await readFile(await download.path(), 'utf8')).toBe('Dear confetti')

    await section.getByRole('button', { name: `Delete ${notes.name}` }).click()
    const dialog = page.getByRole('dialog', { name: `Delete ${notes.name}?` })
    expect(await dialog.innerText()).toContain('The file is deleted for everyone in this project. You can’t undo this.')
    await dialog.getByRole('button', { name: 'Delete file' }).click()
    await expect.poll(() => rows.count()).toBe(0)
    await expect.poll(() => line(`deleted the attachment ${notes.name}`).count()).toBe(1)
  })

  test('refuses a file over 10 MB and still uploads the others', async () => {
    const { section, input, rows } = await openCard()
    await input.setInputFiles([
      { name: 'huge.bin', mimeType: 'application/octet-stream', buffer: Buffer.alloc(10 * 1024 * 1024 + 1) },
      notes
    ])
    const alert = section.getByRole('alert')
    await expect.poll(() => alert.innerText()).toContain('huge.bin is too large')
    expect(await alert.innerText()).toContain('A file can be up to 10 MB.')
    await expect.poll(() => section.getByRole('link', { name: notes.name, exact: true }).count()).toBe(1)
    expect(await rows.count()).toBe(1)
    await alert.getByRole('button', { name: 'Dismiss' }).click()
    await expect.poll(() => alert.count()).toBe(0)
  })

  test('attaches a dropped file', async () => {
    const { page, section } = await openCard()
    const transfer = await page.evaluateHandle(() => {
      const data = new DataTransfer()
      data.items.add(new File(['dropped'], 'dropped.txt', { type: 'text/plain' }))
      return data
    })
    await section.dispatchEvent('dragenter', { dataTransfer: transfer })
    await expect.poll(() => section.innerText()).toContain('Drop to attach to')
    await section.dispatchEvent('drop', { dataTransfer: transfer })
    await expect.poll(() => section.getByRole('link', { name: 'dropped.txt', exact: true }).count()).toBe(1)
  })

  test('lets a viewer download but not upload or delete', async () => {
    const { page, projectId, section, input } = await openCard()
    await input.setInputFiles(notes)
    // The uploading row is a list item too, so wait for the stored file's link.
    await expect.poll(() => section.getByRole('link', { name: `Download ${notes.name}` }).count()).toBe(1)
    await database.update(projectMember).set({ role: 'viewer' }).where(eq(projectMember.projectId, projectId))
    await reloadPage(page)
    await expect.poll(() => section.getByRole('link', { name: `Download ${notes.name}` }).count()).toBe(1)
    expect(await section.getByRole('button').count()).toBe(0)
    expect(await input.count()).toBe(0)
  })
})
