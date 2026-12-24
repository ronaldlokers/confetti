import { randomUUID } from 'node:crypto'

import type { Database } from '#server/database'
import { card } from '#server/database/schema/card'
import { domainEvent } from '#server/database/schema/domain-event'
import { requireProjectRole } from '#server/services/projects/project-access'
import { assertProjectNotArchived } from '#server/services/projects/archive-project'
import type { CreateCardInput, CreateEpicInput } from '#shared/contracts/card'
import { createCardSchema, createEpicSchema } from '#shared/contracts/card'
import { cardCreatedEventSchema } from '#shared/events/card'
import { withStatus } from './card-status'
import { allocateCardNumberAndRank } from './allocate-card-number-and-rank'
import { sectionPositions } from '../projects/sections'
import { resolveEpicId } from './update-card-epic'
import { replaceCardAssignees } from './card-assignees'
import { addedMentions, notifyCardChange } from './notify'

type TransactionalDatabase = Pick<Database, 'transaction'>

export class CardProjectNotFoundError extends Error {
  constructor() {
    super('Project not found')
    this.name = 'CardProjectNotFoundError'
  }
}

export async function createCard(
  database: TransactionalDatabase,
  actorId: string,
  projectId: string,
  input: CreateCardInput
) {
  const { epicKey, assigneeIds, ...values } = createCardSchema.parse(input)
  return createProjectCard(database, actorId, projectId, 'issue', values, epicKey, assigneeIds)
}

export async function createEpic(database: TransactionalDatabase, actorId: string, projectId: string, input: CreateEpicInput) {
  return createProjectCard(database, actorId, projectId, 'epic', createEpicSchema.parse(input))
}

async function createProjectCard(
  database: TransactionalDatabase,
  actorId: string,
  projectId: string,
  type: 'issue' | 'epic',
  values: Omit<CreateCardInput, 'epicKey' | 'assigneeIds'> | CreateEpicInput,
  epicKey?: string | null,
  assigneeIds: string[] = []
) {
  return database.transaction(async (transaction) => {
    const ownedProject = await requireProjectRole(transaction, actorId, { id: projectId }, 'member')

    if (!ownedProject) {
      throw new CardProjectNotFoundError()
    }
    await assertProjectNotArchived(transaction, projectId)

    const epicId = epicKey ? await resolveEpicId(transaction, projectId, ownedProject.prefix, epicKey) : undefined
    const allocation = await allocateCardNumberAndRank(transaction, projectId)
    if ('backlogSection' in values) await sectionPositions(transaction, projectId, values.backlogSection)

    const [createdRow] = await transaction
      .insert(card)
      .values({ projectId, type, ...values, ...allocation, ...(epicId ? { epicId } : {}) })
      .returning()

    if (!createdRow) {
      throw new Error('Card was not returned after creation')
    }
    const created = await withStatus(transaction, createdRow)

    const key = `${ownedProject.prefix}-${created.number}`
    const event = cardCreatedEventSchema.parse({
      id: randomUUID(),
      type: 'card.created',
      version: 1,
      actorId,
      projectId,
      aggregateType: 'card',
      aggregateId: created.id,
      payload: {
        key,
        ...(type === 'epic' ? { type } : {}),
        ...(created.estimate ? { estimate: created.estimate } : {}),
        ...(created.dueDate ? { dueDate: created.dueDate } : {}),
        ...(created.priority ? { priority: created.priority } : {}),
        title: created.title,
        description: created.description,
        backlogSection: created.backlogSection,
        status: created.status,
        statusId: created.statusId,
        statusName: created.statusName,
        rank: created.rank
      },
      occurredAt: new Date()
    })

    await transaction.insert(domainEvent).values(event)
    const assigneeEvents = await replaceCardAssignees(transaction, actorId, { id: created.id, projectId, key }, assigneeIds)
    await notifyCardChange(transaction, created.id, [event, ...assigneeEvents], addedMentions(created.description))

    return { ...created, key }
  })
}
