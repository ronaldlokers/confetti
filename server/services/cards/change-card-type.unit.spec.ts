import { randomUUID } from 'node:crypto'

import { eq } from 'drizzle-orm'
import { expect, test } from 'vitest'

import { CardTypeNotFoundError, listCardTypes } from './card-type'
import { CardTypeChangeError } from './change-card-type'
import { createCard, createEpic } from './create-card'
import { createTask } from './create-task'
import { getCard } from './get-card'
import { listCardEvents } from './list-card-events'
import { updateCard } from './update-card'
import { user } from '#server/database/schema/auth'
import { cardType } from '#server/database/schema/card-type'
import { project } from '#server/database/schema/project'
import { createDefaultSections } from '#server/services/projects/sections'
import { inRollbackTransaction } from '~~/test/helpers/database'
import { syncProjectOwners } from '~~/test/helpers/project-owners'
import { uniquePrefix } from '~~/test/helpers/prefix'

async function setup(tx: Parameters<Parameters<typeof inRollbackTransaction>[0]>[0]) {
  const actorId = randomUUID()
  await tx.insert(user).values({ id: actorId, name: 'Owner', email: `${actorId}@example.com` })
  const [created] = await tx.insert(project).values({ ownerId: actorId, name: 'Confetti', prefix: uniquePrefix() }).returning()
  await syncProjectOwners(tx)
  await createDefaultSections(tx, created!.id)
  const [epicType, issueType, story, bug, taskType] = await listCardTypes(tx, created!.id)
  const create = (input: object = {}) => createCard(tx, actorId, created!.id, { title: 'Card', description: null, backlogSection: 'inbox', ...input })
  const epic = (title: string) => createEpic(tx, actorId, created!.id, { title, description: null })
  const change = (key: string, cardTypeId: string, parentKey?: string | null) => updateCard(tx, actorId, key, { cardTypeId, parentKey })
  const read = async (key: string) => (await getCard(tx, key, actorId))!
  return { actorId, create, epic, change, read, types: { epic: epicType!, issue: issueType!, story: story!, bug: bug!, task: taskType! } }
}

test('an issue becomes a task and back, keeping its key, clearing its estimate and recording both', async () => {
  await inRollbackTransaction(async (tx) => {
    const { actorId, create, epic, change, read, types } = await setup(tx)
    const sprints = await epic('Sprints')
    const parent = await create()
    const card = await create({ epicKey: sprints!.key, estimate: 2, priority: 'high' })

    await expect(change(card!.key, types.task.id)).rejects.toThrow('needs an issue as its parent')
    await change(card!.key, types.task.id, parent!.key)
    expect(await read(card!.key)).toMatchObject({ key: card!.key, type: 'task', parentCardKey: parent!.key, epic: null, estimate: null, priority: 'high' })

    await change(card!.key, types.bug.id, sprints!.key)
    expect(await read(card!.key)).toMatchObject({ type: 'issue', parentCardKey: null, cardType: { name: 'Bug' }, epic: { key: sprints!.key }, estimate: null })

    const events = (await listCardEvents(tx, card!.key, actorId))!.map(event => event.payload)
    expect(events).toContainEqual({
      key: card!.key,
      previous: { cardTypeName: 'Issue', estimate: 2, epicKey: sprints!.key, parentKey: null },
      changes: { cardTypeName: 'Task', estimate: null, epicKey: null, parentKey: parent!.key }
    })
  })
})

test('an issue becomes an epic, losing what epics do not have', async () => {
  await inRollbackTransaction(async (tx) => {
    const { create, change, read, types } = await setup(tx)
    const card = await create({ estimate: 3, priority: 'low', status: 'done' })

    await change(card!.key, types.epic.id)

    expect(await read(card!.key)).toMatchObject({ type: 'epic', estimate: null, priority: null, status: 'todo' })
  })
})

test('children and the type rules of both ends block a change', async () => {
  await inRollbackTransaction(async (tx) => {
    const { actorId, create, epic, change, read, types } = await setup(tx)
    const sprints = await epic('Sprints')
    const withTask = await create({ epicKey: sprints!.key })
    await createTask(tx, actorId, withTask!.key, { title: 'Step' })

    await expect(change(withTask!.key, types.epic.id)).rejects.toThrow('Move or delete its tasks first')
    await expect(change(sprints!.key, types.bug.id)).rejects.toThrow('Move or delete its issues first')

    // The task may only sit under an Issue, so its parent cannot become a Story.
    await tx.update(cardType).set({ parentTypeIds: [types.issue.id] }).where(eq(cardType.id, types.task.id))
    await expect(change(withTask!.key, types.story.id)).rejects.toThrow('cannot be under')

    // A Bug may sit under no epic type, so the change needs another parent.
    await tx.update(cardType).set({ parentTypeIds: [] }).where(eq(cardType.id, types.bug.id))
    const plain = await create({ epicKey: sprints!.key })
    await expect(change(plain!.key, types.bug.id)).rejects.toThrow('cannot be under')
    await change(plain!.key, types.bug.id, null)
    expect(await read(plain!.key)).toMatchObject({ cardType: { name: 'Bug' }, epic: null })

    await tx.update(cardType).set({ archivedAt: new Date() }).where(eq(cardType.id, types.story.id))
    await expect(change(plain!.key, types.story.id)).rejects.toBeInstanceOf(CardTypeNotFoundError)
    await expect(change(plain!.key, types.issue.id, 'XX-1')).rejects.not.toBeInstanceOf(CardTypeChangeError)
  })
})
