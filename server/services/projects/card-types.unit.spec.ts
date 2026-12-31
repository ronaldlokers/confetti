import { randomUUID } from 'node:crypto'

import { asc, eq } from 'drizzle-orm'
import { expect, test } from 'vitest'

import { user } from '#server/database/schema/auth'
import { domainEvent } from '#server/database/schema/domain-event'
import { project } from '#server/database/schema/project'
import { projectMember } from '#server/database/schema/project-member'
import { createCard } from '#server/services/cards/create-card'
import { CardTypeNotFoundError } from '#server/services/cards/card-type'
import { updateCard } from '#server/services/cards/update-card'
import { inRollbackTransaction, type DatabaseTransaction } from '~~/test/helpers/database'
import { syncProjectOwners } from '~~/test/helpers/project-owners'
import { uniquePrefix } from '~~/test/helpers/prefix'
import {
  CardTypeNameConflictError, CardTypeRuleError, createCardType, deleteCardType, listProjectCardTypes, reorderCardTypes, updateCardType
} from './card-types'
import { createDefaultSections } from './sections'

async function seed(transaction: DatabaseTransaction) {
  const ownerId = randomUUID()
  const otherId = randomUUID()
  await transaction.insert(user).values([
    { id: ownerId, name: 'Owner', email: `${ownerId}@example.com` },
    { id: otherId, name: 'Other', email: `${otherId}@example.com` }
  ])
  const [created] = await transaction.insert(project).values({ ownerId, name: 'Types', prefix: uniquePrefix() }).returning()
  await syncProjectOwners(transaction)
  await createDefaultSections(transaction, created!.id)
  const projectId = created!.id
  const db = transaction as never
  const types = async () => (await listProjectCardTypes(transaction, projectId, ownerId, true))!
  const byName = async (name: string) => (await types()).find(type => type.name === name)!
  const create = (input: { title: string, cardTypeId?: string, issueKind?: 'bug' }) =>
    createCard(db, ownerId, projectId, { description: null, backlogSection: 'inbox', ...input })
  return { ownerId, otherId, projectId, db, types, byName, create }
}

const events = (transaction: DatabaseTransaction, projectId: string) =>
  transaction.select({ type: domainEvent.type, payload: domainEvent.payload })
    .from(domainEvent).where(eq(domainEvent.projectId, projectId)).orderBy(asc(domainEvent.occurredAt))

const call = { level: 'issue', name: 'Call', pluralName: 'Calls', icon: 'phone', color: 'teal' } as const

test('creates a type last in menus and writes card_type.created; names are unique ignoring case', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, projectId, db, types } = await seed(transaction)

    const created = await createCardType(db, ownerId, projectId, call)

    expect((await types()).at(-1)).toEqual(created)
    expect(await events(transaction, projectId)).toEqual([
      { type: 'card_type.created', payload: { level: 'issue', name: 'Call', pluralName: 'Calls', icon: 'phone', color: 'teal', description: '' } }
    ])
    await expect(createCardType(db, ownerId, projectId, { ...call, level: 'task', name: 'CALL' })).rejects.toBeInstanceOf(CardTypeNameConflictError)
  })
})

test('a member cannot change card types', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { otherId, projectId, db, byName } = await seed(transaction)
    const bug = await byName('Bug')
    await transaction.insert(projectMember).values({ projectId, userId: otherId, role: 'member' })

    await expect(createCardType(db, otherId, projectId, call)).rejects.toThrow()
    await expect(updateCardType(db, otherId, projectId, bug.id, { name: 'Defect' })).rejects.toThrow()
    await expect(deleteCardType(db, otherId, projectId, bug.id)).rejects.toThrow()
    expect(await events(transaction, projectId)).toEqual([])
  })
})

test('writes only what changes on an edit', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, projectId, db, byName } = await seed(transaction)
    const bug = await byName('Bug')

    await updateCardType(db, ownerId, projectId, bug.id, { name: 'Defect', color: 'red' })
    await updateCardType(db, ownerId, projectId, bug.id, { name: 'Defect', archived: false })

    expect(await events(transaction, projectId)).toEqual([
      { type: 'card_type.updated', payload: { name: 'Defect', changes: { name: 'Defect' }, previous: { name: 'Bug' } } }
    ])
  })
})

test('an archived type keeps its cards, takes no new ones and is skipped as the default', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, projectId, db, byName, create } = await seed(transaction)
    const issue = await byName('Issue')
    const story = await byName('Story')
    const bug = await byName('Bug')
    const old = await create({ title: 'Old', issueKind: 'bug' })

    await updateCardType(db, ownerId, projectId, bug.id, { archived: true })
    await updateCardType(db, ownerId, projectId, issue.id, { archived: true })

    expect((await byName('Bug')).cardCount).toBe(1)
    expect((await listProjectCardTypes(transaction, projectId, ownerId))!.map(type => type.name)).toEqual(['Epic', 'Story', 'Task'])
    await expect(create({ title: 'By id', cardTypeId: bug.id })).rejects.toBeInstanceOf(CardTypeNotFoundError)
    await expect(create({ title: 'By kind', issueKind: 'bug' })).rejects.toBeInstanceOf(CardTypeNotFoundError)
    expect((await create({ title: 'Default' })).cardType?.id).toBe(story.id)
    expect((await updateCard(db, ownerId, old.key, { title: 'Still a bug', issueKind: 'bug' })).cardType?.id).toBe(bug.id)

    await updateCardType(db, ownerId, projectId, bug.id, { archived: false })
    expect((await create({ title: 'Back', issueKind: 'bug' })).cardType?.id).toBe(bug.id)
  })
})

test('every level keeps one active type', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, projectId, db, byName } = await seed(transaction)
    const task = await byName('Task')

    await expect(updateCardType(db, ownerId, projectId, task.id, { archived: true })).rejects.toBeInstanceOf(CardTypeRuleError)
    await expect(deleteCardType(db, ownerId, projectId, task.id)).rejects.toBeInstanceOf(CardTypeRuleError)

    // An archived type does not count, and can itself be deleted.
    const step = (await createCardType(db, ownerId, projectId, { ...call, level: 'task' }))!
    await updateCardType(db, ownerId, projectId, step.id, { archived: true })
    await expect(deleteCardType(db, ownerId, projectId, task.id)).rejects.toBeInstanceOf(CardTypeRuleError)
    expect(await deleteCardType(db, ownerId, projectId, step.id)).toBe(true)
  })
})

test('deletes only a type no card has', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, projectId, db, byName, types, create } = await seed(transaction)
    const bug = await byName('Bug')
    const story = await byName('Story')
    await create({ title: 'A bug', cardTypeId: bug.id })

    await expect(deleteCardType(db, ownerId, projectId, bug.id)).rejects.toThrow('Archive it instead')
    expect(await deleteCardType(db, ownerId, projectId, story.id)).toBe(true)

    expect((await types()).map(type => type.name)).toEqual(['Epic', 'Issue', 'Bug', 'Task'])
    expect((await events(transaction, projectId)).at(-1)).toEqual({ type: 'card_type.deleted', payload: { name: 'Story' } })
  })
})

test('reorders when every type is listed once', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, projectId, db, types } = await seed(transaction)
    const ids = (await types()).map(type => type.id)

    await expect(reorderCardTypes(db, ownerId, projectId, ids.slice(1))).rejects.toBeInstanceOf(CardTypeRuleError)
    await reorderCardTypes(db, ownerId, projectId, ids)
    expect(await events(transaction, projectId)).toEqual([])

    await reorderCardTypes(db, ownerId, projectId, [...ids].reverse())
    expect((await types()).map(type => type.id)).toEqual([...ids].reverse())
    expect((await events(transaction, projectId)).map(event => event.type)).toEqual(['card_type.reordered'])
  })
})
