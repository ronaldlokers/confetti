import { randomUUID } from 'node:crypto'
import { env } from 'node:process'
import { eq } from 'drizzle-orm'
import { TransactionRollbackError } from 'drizzle-orm/errors'
import { afterAll, expect, test } from 'vitest'

import { createDatabase, type Database } from '#server/database'
import { user } from '#server/database/schema/auth'
import { project } from '#server/database/schema/project'
import { ArchivedProjectError } from '#server/services/projects/archive-project'
import { createDefaultSections } from '#server/services/projects/sections'
import { syncProjectOwners } from '~~/test/helpers/project-owners'
import { changeLink, listLinks } from './card-links'
import { createCard, createEpic } from './create-card'
import { createTask } from './create-task'
import { updateCard } from './update-card'
import { moveCard } from './move-card'
import { getCard } from './get-card'
import { deleteCard } from './delete-card'
import { listCardEvents } from './list-card-events'
import { setCardArchived } from './archive-card'

const databaseUrl = env.CONFETTI_DATABASE_URL
if (!databaseUrl || new URL(databaseUrl).pathname !== '/confetti_test') throw new Error('Requires confetti_test')
const db = createDatabase(databaseUrl)
afterAll(() => db.$client.end())
type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]

async function fixture(run: (tx: Tx, owner: string, projectId: string, a: string, b: string, c: string) => Promise<void>) {
  await expect(db.transaction(async (tx) => {
    const owner = randomUUID()
    await tx.insert(user).values({ id: owner, name: 'Owner', email: `${owner}@example.com` })
    const [created] = await tx.insert(project).values({ ownerId: owner, name: 'Links', prefix: 'LK' }).returning()
    await syncProjectOwners(tx)
    const id = created!.id
    await createDefaultSections(tx, id)
    const issue = (title: string) => createCard(tx, owner, id, { title, description: null, backlogSection: 'ready' })
    const a = await issue('First')
    const b = await issue('Second')
    const c = await createTask(tx, owner, a.key, { title: 'Task' })
    await run(tx, owner, id, a.key, b.key, c.key)
    tx.rollback()
  })).rejects.toBeInstanceOf(TransactionRollbackError)
}

test('stores a symmetric link once and records both ends of each change', () => fixture(async (tx, owner, id, a, b, c) => {
  const change = (target: string) => changeLink(tx, owner, a, { kind: 'relates_to', target })
  await expect(change(a)).rejects.toMatchObject({ status: 422 })
  await expect(change('ZZ-1')).rejects.toMatchObject({ status: 404 })
  const epic = await createEpic(tx, owner, id, { title: 'Epic', description: null })
  await expect(change(epic.key)).rejects.toMatchObject({ status: 404 })
  await expect(listLinks(tx, randomUUID(), a)).rejects.toMatchObject({ status: 404 })
  const link = await change(c)
  await expect(changeLink(tx, owner, c, { kind: 'relates_to', target: a })).rejects.toMatchObject({ status: 409 })
  await expect(changeLink(tx, owner, b, { remove: link.id })).rejects.toMatchObject({ status: 404 })
  await changeLink(tx, owner, c, { kind: 'duplicates', target: a })
  expect(await listLinks(tx, owner, a)).toEqual(expect.arrayContaining([
    expect.objectContaining({ key: c, relationship: 'duplicated_by' }),
    expect.objectContaining({ key: c, relationship: 'relates_to' })
  ]))
  await changeLink(tx, owner, c, { remove: link.id })
  for (const key of [a, c]) {
    const events = await listCardEvents(tx, key, owner)
    expect(events?.filter(event => event.type === 'card.link.changed')).toHaveLength(3)
    expect(events).toContainEqual(expect.objectContaining({ payload: expect.objectContaining({ removed: true, key }) }))
    expect((await getCard(tx, key, owner))?.status).toBe('todo')
  }
  await deleteCard(tx, owner, c)
  expect(await listLinks(tx, owner, a)).toEqual([])
}))

test('prevents direct and transitive cycles, including archived paths, and enforces both status routes', () => fixture(async (tx, owner, _, a, b, c) => {
  const block = (key: string, target: string) => changeLink(tx, owner, key, { kind: 'blocks', target })
  const status = (key: string, status: 'todo' | 'done' | 'in_progress') => updateCard(tx, owner, key, { status })
  await status(b, 'in_progress')
  await block(a, b)
  await expect(block(a, b)).rejects.toMatchObject({ status: 409 })
  await expect(block(b, a)).rejects.toThrow(/cycle/)
  await block(b, c)
  await expect(block(c, a)).rejects.toThrow(/cycle/)
  expect((await getCard(tx, b, owner))?.status).toBe('in_progress')
  await expect(status(c, 'done')).rejects.toThrow(/blockers/)
  await status(b, 'todo')
  await expect(status(b, 'in_progress')).rejects.toThrow(/blockers/)
  await expect(moveCard(tx, owner, b, { status: 'done', backlogSection: 'ready', beforeCardKey: null })).rejects.toThrow(/blockers/)
  await setCardArchived(tx, owner, b, true)
  await expect(block(c, a)).rejects.toThrow(/cycle/)
  await expect(block(c, b)).rejects.toMatchObject({ status: 409 })
  expect(await listLinks(tx, owner, c)).toMatchObject([{ archived: true, relationship: 'blocked_by' }])
  await status(c, 'done')
  await setCardArchived(tx, owner, b, false)
  expect(await getCard(tx, c, owner)).toMatchObject({ status: 'done', blockers: [{ key: b, active: true }] })
  await status(a, 'done')
  await status(b, 'done')
  await status(a, 'todo')
  expect(await getCard(tx, b, owner)).toMatchObject({ status: 'done', blockers: [{ key: a, active: true }] })
}))

test('links across projects by full key, blocks and rejects cycles there, and respects archived projects', () => fixture(async (tx, owner, id, a, b) => {
  const [other] = await tx.insert(project).values({ ownerId: owner, name: 'Other', prefix: 'OT' }).returning()
  await syncProjectOwners(tx)
  await createDefaultSections(tx, other!.id)
  const x = (await createCard(tx, owner, other!.id, { title: 'Elsewhere', description: null, backlogSection: 'ready' })).key
  const block = (key: string, target: string) => changeLink(tx, owner, key, { kind: 'blocks', target })

  // A token scoped to one project neither reaches nor reveals the other.
  await expect(changeLink(tx, owner, a, { kind: 'blocks', target: x }, { read: [id], write: [id] })).rejects.toMatchObject({ status: 404 })
  await block(a, x)
  expect(await listLinks(tx, owner, a, { read: [id] })).toEqual([])
  const scoped = (await listLinks(tx, owner, a))[0]!
  await expect(changeLink(tx, owner, a, { remove: scoped.id }, { read: [id, other!.id], write: [id] })).rejects.toMatchObject({ status: 404 })
  expect(await listLinks(tx, owner, a)).toEqual([expect.objectContaining({ key: x, project: 'Other', relationship: 'blocks' })])
  expect(await listLinks(tx, owner, x)).toEqual([expect.objectContaining({ key: a, project: 'Links', relationship: 'blocked_by' })])
  await expect(updateCard(tx, owner, x, { status: 'in_progress' })).rejects.toThrow(/blockers/)
  expect(await getCard(tx, x, owner)).toMatchObject({ blockers: [{ key: a, active: true }] })
  await block(x, b)
  await expect(block(b, a)).rejects.toThrow(/cycle/)

  await tx.update(project).set({ archivedAt: new Date() }).where(eq(project.id, other!.id))
  await expect(changeLink(tx, owner, a, { kind: 'relates_to', target: x })).rejects.toBeInstanceOf(ArchivedProjectError)
  const link = (await listLinks(tx, owner, a))[0]!
  await changeLink(tx, owner, a, { remove: link.id })
  expect(await listLinks(tx, owner, x)).toEqual([expect.objectContaining({ key: b, relationship: 'blocks' })])
  // Each end's timeline holds every change to it, whichever project the change came from.
  for (const [key, count] of [[a, 2], [x, 3]] as const) {
    const events = (await listCardEvents(tx, key, owner))?.filter(event => event.type === 'card.link.changed')
    expect(events).toHaveLength(count)
  }

  await deleteCard(tx, owner, b)
  expect(await listLinks(tx, owner, x)).toEqual([])
}))
