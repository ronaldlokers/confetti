import { randomUUID } from 'node:crypto'

import { and, eq } from 'drizzle-orm'

import type { Database } from '#server/database'
import { card } from '#server/database/schema/card'
import { domainEvent } from '#server/database/schema/domain-event'
import { project } from '#server/database/schema/project'
import { requireProjectRole } from '#server/services/projects/project-access'
import { assertProjectNotArchived } from '#server/services/projects/archive-project'
import type { CreateTaskInput } from '#shared/contracts/card'
import { createTaskSchema } from '#shared/contracts/card'
import { cardCreatedEventSchema } from '#shared/events/card'
import { withStatus } from './card-status'
import { allocateCardNumberAndRank } from './allocate-card-number-and-rank'
import { assertNotArchived } from './archive-card'
import { resolveTaskTypeId } from './card-type'

type TransactionalDatabase = Pick<Database, 'transaction'>

export class TaskParentNotFoundError extends Error {
  constructor() {
    super('Task parent not found')
    this.name = 'TaskParentNotFoundError'
  }
}

export async function createTask(
  database: TransactionalDatabase,
  actorId: string,
  parentKey: string,
  input: CreateTaskInput
) {
  const values = createTaskSchema.parse(input)
  const separator = parentKey.lastIndexOf('-')
  const prefix = parentKey.slice(0, separator)
  const number = Number(parentKey.slice(separator + 1))

  return database.transaction(async (transaction) => {
    if (!await requireProjectRole(transaction, actorId, { prefix }, 'member')) throw new TaskParentNotFoundError()
    const [parent] = await transaction
      .select({ card, prefix: project.prefix })
      .from(card)
      .innerJoin(project, eq(card.projectId, project.id))
      .where(and(
        eq(project.prefix, prefix),
        eq(card.number, number),
        eq(card.type, 'issue')
      ))
      .limit(1)

    if (!parent) throw new TaskParentNotFoundError()
    assertNotArchived(parent.card)
    await assertProjectNotArchived(transaction, parent.card.projectId)

    const typeId = await resolveTaskTypeId(transaction, parent.card.projectId, parent.card.typeId)
    const allocation = await allocateCardNumberAndRank(transaction, parent.card.projectId)

    const [createdRow] = await transaction
      .insert(card)
      .values({
        projectId: parent.card.projectId,
        type: 'task',
        typeId,
        parentCardId: parent.card.id,
        title: values.title,
        dueDate: values.dueDate,
        priority: values.priority,
        ...allocation
      })
      .returning()

    if (!createdRow) throw new Error('Task was not returned after creation')
    const created = await withStatus(transaction, createdRow)

    const key = `${parent.prefix}-${created.number}`
    const now = new Date()
    const event = cardCreatedEventSchema.parse({
      id: randomUUID(),
      type: 'card.created',
      version: 1,
      actorId,
      projectId: created.projectId,
      aggregateType: 'card',
      aggregateId: created.id,
      payload: {
        key,
        parentCardId: parent.card.id,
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
      occurredAt: now
    })
    await transaction.insert(domainEvent).values(event)

    return { ...created, key }
  })
}
