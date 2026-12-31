import { randomUUID } from 'node:crypto'

import type { Database } from '#server/database'
import { card } from '#server/database/schema/card'
import { domainEvent } from '#server/database/schema/domain-event'
import { requireProjectRole } from '#server/services/projects/project-access'
import { assertProjectNotArchived } from '#server/services/projects/archive-project'
import type { CreateCardInput, CreateEpicInput } from '#shared/contracts/card'
import { createCardSchema, createEpicSchema } from '#shared/contracts/card'
import { cardCreatedEventSchema } from '#shared/events/card'
import { listCardLabels } from './card-filter-sql'
import { applyLabel } from './card-labels'
import { defaultStatusId, resolveStatus, withStatus } from './card-status'
import { assertEpicAllowed, resolveMainTypeId } from './card-type'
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
  const { epicKey, assigneeIds, labelIds, status, issueKind, cardTypeId, ...values } = createCardSchema.parse(input)
  return createProjectCard(database, actorId, projectId, 'issue', values, { epicKey, assigneeIds, labelIds, status, issueKind, cardTypeId })
}

export async function createEpic(database: TransactionalDatabase, actorId: string, projectId: string, input: CreateEpicInput) {
  return createProjectCard(database, actorId, projectId, 'epic', createEpicSchema.parse(input))
}

// The input that is not a plain column of the card.
type IssueOnly = 'epicKey' | 'assigneeIds' | 'labelIds' | 'status' | 'issueKind' | 'cardTypeId'

async function createProjectCard(
  database: TransactionalDatabase,
  actorId: string,
  projectId: string,
  type: 'issue' | 'epic',
  values: Omit<CreateCardInput, IssueOnly> | CreateEpicInput,
  { epicKey, assigneeIds = [], labelIds = [], status, issueKind, cardTypeId }: Pick<CreateCardInput, IssueOnly> = {}
) {
  return database.transaction(async (transaction) => {
    const ownedProject = await requireProjectRole(transaction, actorId, { id: projectId }, 'member')

    if (!ownedProject) {
      throw new CardProjectNotFoundError()
    }
    await assertProjectNotArchived(transaction, projectId)

    const epicId = epicKey ? await resolveEpicId(transaction, projectId, ownedProject.prefix, epicKey) : undefined
    // Neither given: the trigger takes the first type of this level.
    const typeWanted = cardTypeId ? { id: cardTypeId } : issueKind !== undefined ? { kind: issueKind } : undefined
    const typeId = typeWanted ? await resolveMainTypeId(transaction, projectId, typeWanted) : undefined
    if (type === 'issue') await assertEpicAllowed(transaction, projectId, typeId, epicId ?? null)
    const allocation = await allocateCardNumberAndRank(transaction, projectId)
    if ('backlogSection' in values) await sectionPositions(transaction, projectId, values.backlogSection)

    const statusId = status === undefined ? undefined : (await resolveStatus(transaction, projectId, status)).id
    const statusSet = statusId !== undefined && statusId !== await defaultStatusId(transaction, projectId)

    const [createdRow] = await transaction
      .insert(card)
      .values({ projectId, type, ...values, ...allocation, ...(epicId ? { epicId } : {}), ...(statusId ? { statusId } : {}), ...(typeId ? { typeId } : {}) })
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
        ...(statusSet ? { statusSet } : {}),
        rank: created.rank
      },
      occurredAt: new Date()
    })

    await transaction.insert(domainEvent).values(event)
    const assigneeEvents = await replaceCardAssignees(transaction, actorId, { id: created.id, projectId, key }, assigneeIds)
    await notifyCardChange(transaction, created.id, [event, ...assigneeEvents], addedMentions(created.description))

    // In a fixed order, so two calls with the same labels lock them alike.
    for (const labelId of [...labelIds].sort()) await applyLabel(transaction, actorId, { id: created.id, projectId, key }, labelId, true)

    return { ...created, key, labels: await listCardLabels(transaction, projectId, created.id) }
  })
}
