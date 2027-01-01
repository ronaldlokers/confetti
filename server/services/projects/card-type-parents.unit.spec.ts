import { randomUUID } from 'node:crypto'

import { and, eq } from 'drizzle-orm'
import { expect, test } from 'vitest'

import { user } from '#server/database/schema/auth'
import { card } from '#server/database/schema/card'
import { domainEvent } from '#server/database/schema/domain-event'
import { project } from '#server/database/schema/project'
import { createCard, createEpic } from '#server/services/cards/create-card'
import { createTask } from '#server/services/cards/create-task'
import { updateCardEpic } from '#server/services/cards/update-card-epic'
import { inRollbackTransaction, type DatabaseTransaction } from '~~/test/helpers/database'
import { syncProjectOwners } from '~~/test/helpers/project-owners'
import { uniquePrefix } from '~~/test/helpers/prefix'
import { createCardType, deleteCardType, listProjectCardTypes, updateCardType } from './card-types'
import { createDefaultSections } from './sections'

async function seed(transaction: DatabaseTransaction) {
  const ownerId = randomUUID()
  await transaction.insert(user).values({ id: ownerId, name: 'Owner', email: `${ownerId}@example.com` })
  const [created] = await transaction.insert(project).values({ ownerId, name: 'Parents', prefix: uniquePrefix() }).returning()
  await syncProjectOwners(transaction)
  await createDefaultSections(transaction, created!.id)
  const projectId = created!.id
  const db = transaction as never
  const byName = async (name: string) => (await listProjectCardTypes(transaction, projectId, ownerId, true))!.find(type => type.name === name)!
  const update = async (name: string, input: Parameters<typeof updateCardType>[4]) =>
    updateCardType(db, ownerId, projectId, (await byName(name)).id, input)
  const addType = async (level: 'epic' | 'task', name: string) =>
    (await createCardType(db, ownerId, projectId, { level, name, pluralName: `${name}s`, icon: 'phone', color: 'teal' }))!
  const epic = (title: string) => createEpic(db, ownerId, projectId, { title, description: null })
  const issue = (input: { epicKey?: string, cardTypeId?: string } = {}) =>
    createCard(db, ownerId, projectId, { title: 'Card', description: null, backlogSection: 'inbox', ...input })
  const task = (parentKey: string) => createTask(db, ownerId, parentKey, { title: 'Step' })
  const setEpic = (key: string, epicKey: string | null) => updateCardEpic(db, ownerId, key, { epicKey })
  return { ownerId, projectId, db, byName, update, addType, epic, issue, task, setEpic }
}

test('by default an epic is optional and every adjacent type is allowed', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { byName } = await seed(transaction)
    expect(await byName('Issue')).toMatchObject({ parentTypeIds: null, parentRequired: false })
    expect(await byName('Task')).toMatchObject({ parentTypeIds: null, parentRequired: true })
  })
})

test('a type that needs an epic refuses a card without one, and keeps the epic it has', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { update, epic, issue, setEpic } = await seed(transaction)
    const old = await issue()
    const parent = await epic('Epic')
    await update('Issue', { parentRequired: true })

    // No type given: the rules of the default type apply.
    await expect(issue()).rejects.toThrow('A Issue card needs an epic.')
    const made = await issue({ epicKey: parent.key })
    await expect(setEpic(made.key, null)).rejects.toThrow('A Issue card needs an epic.')
    // A card from before the rule is left alone until its epic changes.
    await expect(setEpic(old.key, null)).resolves.toMatchObject({ epic: null })
  })
})

test('only an allowed epic type can be chosen, on create and on a change', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { byName, update, addType, epic, issue, setEpic } = await seed(transaction)
    const parent = await epic('Epic')
    const linked = await issue({ epicKey: parent.key })
    const goal = await addType('epic', 'Goal')
    await update('Issue', { parentTypeIds: [goal.id] })

    const refused = 'A Issue card cannot be under this epic\'s type.'
    await expect(issue({ epicKey: parent.key })).rejects.toThrow(refused)
    await expect(issue({ cardTypeId: (await byName('Bug')).id, epicKey: parent.key })).resolves.toBeDefined()
    const loose = await issue()
    await expect(setEpic(loose.key, parent.key)).rejects.toThrow(refused)
    // The same epic again is no change.
    await expect(setEpic(linked.key, parent.key)).resolves.toBeDefined()
  })
})

test('a task takes the first step type that allows its parent, and is refused when none does', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { byName, update, addType, issue, task } = await seed(transaction)
    const bugType = await byName('Bug')
    const check = await addType('task', 'Check')
    await update('Task', { parentTypeIds: [bugType.id] })
    const plain = await issue()
    const bug = await issue({ cardTypeId: bugType.id })
    const typeOf = async (id: string) => (await transaction.select({ typeId: card.typeId }).from(card).where(eq(card.id, id)))[0]!.typeId

    expect(await typeOf((await task(bug.key)).id)).toBe((await byName('Task')).id)
    expect(await typeOf((await task(plain.key)).id)).toBe(check.id)
    await update('Check', { parentTypeIds: [] })
    await expect(task(plain.key)).rejects.toThrow('No step type may sit under this card\'s type.')
  })
})

test('parent types are stored in menu order, all of them as null, with an event', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { projectId, byName, update } = await seed(transaction)
    const ids = [(await byName('Issue')).id, (await byName('Story')).id, (await byName('Bug')).id]

    expect((await update('Task', { parentTypeIds: [ids[2]!, ids[0]!] }))!.parentTypeIds).toEqual([ids[0], ids[2]])
    // The same list again is no change.
    await update('Task', { parentTypeIds: [ids[0]!, ids[2]!] })
    expect((await update('Task', { parentTypeIds: ids }))!.parentTypeIds).toBeNull()
    // Unchanged values write no event.
    await update('Task', { parentTypeIds: null, parentRequired: true })

    const events = await transaction.select({ payload: domainEvent.payload }).from(domainEvent)
      .where(and(eq(domainEvent.projectId, projectId), eq(domainEvent.type, 'card_type.updated')))
    expect(events).toHaveLength(2)
  })
})

test('refuses parent rules that cannot hold', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { byName, update } = await seed(transaction)
    const bug = (await byName('Bug')).id

    await expect(update('Epic', { parentRequired: true })).rejects.toThrow('Collections types have no parent.')
    await expect(update('Task', { parentRequired: false })).rejects.toThrow('A step always needs a parent.')
    await expect(update('Issue', { parentTypeIds: [bug] })).rejects.toThrow('A parent type must be a card type of the level above.')
    await expect(update('Issue', { parentTypeIds: [], parentRequired: true })).rejects.toThrow('A required parent needs at least one allowed type.')
  })
})

test('deleting the only allowed parent type allows them all again', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, projectId, db, byName, update, addType } = await seed(transaction)
    const goal = await addType('epic', 'Goal')
    await update('Issue', { parentTypeIds: [goal.id], parentRequired: true })

    await deleteCardType(db, ownerId, projectId, goal.id)

    expect((await byName('Issue')).parentTypeIds).toBeNull()
  })
})
