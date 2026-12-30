import { randomUUID } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import { expect, test } from 'vitest'

import { user } from '#server/database/schema/auth'
import { project } from '#server/database/schema/project'
import { projectMember } from '#server/database/schema/project-member'
import { createDefaultSections } from '#server/services/projects/sections'
import { attachmentNameSchema } from '#shared/contracts/attachment'
import { inRollbackTransaction, type DatabaseTransaction } from '~~/test/helpers/database'
import { syncProjectOwners } from '~~/test/helpers/project-owners'
import { setCardArchived } from './archive-card'
import { addAttachment, deleteAttachment, listAttachments, readAttachment } from './card-attachments'
import { createCard } from './create-card'
import { deleteCard } from './delete-card'
import { listCardEvents } from './list-card-events'

async function fixture(run: (tx: DatabaseTransaction, owner: string, viewer: string, a: string, b: string) => Promise<void>) {
  await inRollbackTransaction(async (tx) => {
    const [owner, viewer] = [randomUUID(), randomUUID()]
    await tx.insert(user).values([owner, viewer].map(id => ({ id, name: id === owner ? 'Owner' : 'Viewer', email: `${id}@example.com` })))
    const [created] = await tx.insert(project).values({ ownerId: owner, name: 'Files', prefix: 'AT' }).returning()
    await syncProjectOwners(tx)
    await tx.insert(projectMember).values({ projectId: created!.id, userId: viewer, role: 'viewer' })
    await createDefaultSections(tx, created!.id)
    const issue = (title: string) => createCard(tx, owner, created!.id, { title, description: null, backlogSection: 'ready' })
    await run(tx, owner, viewer, (await issue('First')).key, (await issue('Second')).key)
  })
}

const bytes = Buffer.from([0, 1, 2, 255])
const stored = async (tx: DatabaseTransaction) => (await tx.execute(sql`select 1 from card_attachment_content`)).rows.length

test('keeps the bytes of a file and records adding and deleting it', () => fixture(async (tx, owner, viewer, a) => {
  const added = await addAttachment(tx, owner, a, 'cv.pdf', bytes)
  expect(added).toMatchObject({ name: 'cv.pdf', size: 4, uploadedBy: { id: owner, name: 'Owner' } })
  expect(await listAttachments(tx, viewer, a)).toEqual([added])
  expect(await readAttachment(tx, viewer, a, added.id)).toEqual({ name: 'cv.pdf', content: bytes })
  await deleteAttachment(tx, owner, a, added.id)
  expect(await listAttachments(tx, owner, a)).toEqual([])
  expect(await stored(tx)).toBe(0)
  const events = await listCardEvents(tx, a, owner)
  expect(events?.flatMap(event => event.type === 'card.attachment.changed' ? [event.payload] : []).sort((x, y) => x.action.localeCompare(y.action))).toEqual([
    { key: a, action: 'added', name: 'cv.pdf' },
    { key: a, action: 'deleted', name: 'cv.pdf' }
  ])
}))

test('lets a viewer only read, and hides a file from another card and from outsiders', () => fixture(async (tx, owner, viewer, a, b) => {
  const added = await addAttachment(tx, owner, a, 'cv.pdf', bytes)
  await expect(addAttachment(tx, viewer, a, 'x', bytes)).rejects.toMatchObject({ name: 'ProjectForbiddenError' })
  await expect(deleteAttachment(tx, viewer, a, added.id)).rejects.toMatchObject({ name: 'ProjectForbiddenError' })
  await expect(readAttachment(tx, owner, b, added.id)).rejects.toMatchObject({ status: 404 })
  await expect(deleteAttachment(tx, owner, b, added.id)).rejects.toMatchObject({ status: 404 })
  await expect(readAttachment(tx, randomUUID(), a, added.id)).rejects.toMatchObject({ status: 404 })
  await expect(listAttachments(tx, randomUUID(), a)).rejects.toMatchObject({ status: 404 })
}))

test('keeps an archived card read-only and removes the files of a deleted card', () => fixture(async (tx, owner, _viewer, a) => {
  const added = await addAttachment(tx, owner, a, 'cv.pdf', bytes)
  await setCardArchived(tx, owner, a, true)
  await expect(addAttachment(tx, owner, a, 'x', bytes)).rejects.toMatchObject({ status: 409 })
  await expect(deleteAttachment(tx, owner, a, added.id)).rejects.toMatchObject({ status: 409 })
  expect((await readAttachment(tx, owner, a, added.id)).content).toEqual(bytes)
  await deleteCard(tx, owner, a)
  expect(await stored(tx)).toBe(0)
}))

test('strips what does not belong in a file name', () => {
  expect(attachmentNameSchema.parse(' ../a\\b\r\n"c"‮ é.pdf ')).toBe('..ab"c" é.pdf')
  expect(attachmentNameSchema.safeParse('/\n').success).toBe(false)
  expect(attachmentNameSchema.safeParse('a'.repeat(256)).success).toBe(false)
})

test('keeps an archived project read-only', () => fixture(async (tx, owner, _viewer, a) => {
  await tx.update(project).set({ archivedAt: new Date() }).where(eq(project.prefix, 'AT'))
  await expect(addAttachment(tx, owner, a, 'x', bytes)).rejects.toMatchObject({ name: 'ArchivedProjectError' })
}))
