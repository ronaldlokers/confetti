import { randomUUID } from 'node:crypto'

import { and, asc, count, eq, ne, sql } from 'drizzle-orm'

import type { Database } from '#server/database'
import { card } from '#server/database/schema/card'
import { domainEvent } from '#server/database/schema/domain-event'
import { project } from '#server/database/schema/project'
import { replaceFromStatus } from '#server/services/connectors/card-moves'
import { requireProjectRole } from '#server/services/projects/project-access'
import { projectStatus } from '#server/database/schema/project-status'
import { assertProjectNotArchived } from '#server/services/projects/archive-project'
import type { CardStatus } from '#shared/constants/card'
import { statusCreateInputSchema, statusUpdateInputSchema, type StatusCreateInput, type StatusUpdateInput } from '#shared/contracts/status'
import { cardUpdatedEventSchema } from '#shared/events/card'

export class StatusNameConflictError extends Error {
  constructor() {
    super('A status with this name already exists')
    this.name = 'StatusNameConflictError'
  }
}

/** A change the project's status rules refuse; the message says why. */
export class StatusRuleError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'StatusRuleError'
  }
}

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0]
type StatusRow = typeof projectStatus.$inferSelect

// pg reports the violated constraint; drizzle wraps the driver error in `cause`.
function isNameConflict(error: unknown) {
  const cause = (error as { cause?: unknown })?.cause ?? error
  const { code, constraint } = (cause ?? {}) as { code?: string, constraint?: string }
  return code === '23505' && constraint === 'project_status_project_id_name_unique'
}

async function rethrowConflict<T>(write: Promise<T>) {
  try {
    return await write
  } catch (error) {
    if (isNameConflict(error)) throw new StatusNameConflictError()
    throw error
  }
}

/** Locks the owner's live project for the change; false when it is not the owner's. */
async function begin(transaction: Transaction, actorId: string, projectId: string) {
  if (!await requireProjectRole(transaction, actorId, { id: projectId }, 'owner')) return false
  await assertProjectNotArchived(transaction, projectId)
  return true
}

async function findStatus(transaction: Transaction, projectId: string, statusId: string) {
  const [found] = await transaction.select().from(projectStatus)
    .where(and(eq(projectStatus.projectId, projectId), eq(projectStatus.id, statusId))).limit(1)
  return found
}

// A project always keeps one status in to do and one in done.
async function assertKeepsCategory(transaction: Transaction, status: StatusRow, nextCategory: CardStatus | null) {
  if (status.category === nextCategory || (status.category !== 'todo' && status.category !== 'done')) return
  const [others] = await transaction.select({ total: count() }).from(projectStatus)
    .where(and(eq(projectStatus.projectId, status.projectId), eq(projectStatus.category, status.category), ne(projectStatus.id, status.id)))
  if (!others?.total) {
    throw new StatusRuleError(`A project needs at least one ${status.category === 'todo' ? 'to do' : 'done'} status.`)
  }
}

/** One card.updated event per card holding `from`, so timelines and completion dates follow the move to `to`. */
async function movedEvents(transaction: Transaction, actorId: string, projectId: string, from: StatusRow, to: StatusRow) {
  const [owner] = await transaction.select({ prefix: project.prefix }).from(project).where(eq(project.id, projectId))
  const moved = await transaction.select({ id: card.id, number: card.number, parentCardId: card.parentCardId, title: card.title })
    .from(card).where(eq(card.statusId, from.id))
  const now = new Date()
  return moved.map(row => cardUpdatedEventSchema.parse({
    id: randomUUID(),
    type: 'card.updated',
    version: 1,
    actorId,
    projectId,
    aggregateType: 'card',
    aggregateId: row.id,
    payload: {
      key: `${owner!.prefix}-${row.number}`,
      previous: { status: from.category, statusId: from.id, statusName: from.name },
      changes: { status: to.category, statusId: to.id, statusName: to.name },
      ...(row.parentCardId ? { parentCardId: row.parentCardId, title: row.title } : {})
    },
    occurredAt: now
  }))
}

/** Adds a status last on the board. Undefined when the project is not the owner's. */
export async function createStatus(database: Pick<Database, 'transaction'>, actorId: string, projectId: string, input: StatusCreateInput) {
  const { name, category } = statusCreateInputSchema.parse(input)
  return database.transaction(async (transaction) => {
    if (!await begin(transaction, actorId, projectId)) return undefined
    const [last] = await transaction.select({ max: sql<number>`coalesce(max(${projectStatus.position}), 0)` })
      .from(projectStatus).where(eq(projectStatus.projectId, projectId))
    const [created] = await rethrowConflict(transaction.insert(projectStatus)
      .values({ projectId, name, category, position: (last?.max ?? 0) + 1 }).returning())
    return { ...created!, cardCount: 0 }
  })
}

/**
 * Renames a status or moves it to another category. Cards that change category get a card.updated event each.
 * Undefined when the status is not found in the owner's project.
 */
export async function updateStatus(database: Pick<Database, 'transaction'>, actorId: string, projectId: string, statusId: string, input: StatusUpdateInput) {
  const values = statusUpdateInputSchema.parse(input)
  return database.transaction(async (transaction) => {
    if (!await begin(transaction, actorId, projectId)) return undefined
    const status = await findStatus(transaction, projectId, statusId)
    if (!status) return undefined
    await assertKeepsCategory(transaction, status, values.category ?? status.category)

    const [updated] = await rethrowConflict(transaction.update(projectStatus)
      .set({ name: values.name ?? status.name, category: values.category ?? status.category })
      .where(eq(projectStatus.id, status.id)).returning())

    const [held] = await transaction.select({ total: count() }).from(card).where(eq(card.statusId, status.id))
    if (held?.total && updated!.category !== status.category) {
      const events = await movedEvents(transaction, actorId, projectId, status, updated!)
      await transaction.insert(domainEvent).values(events)
    }
    return { ...updated!, cardCount: held?.total ?? 0 }
  })
}

/**
 * Deletes a status. Cards that hold it move to `moveTo` (required then) with a card.updated event each.
 * Undefined when the status is not found in the owner's project.
 */
export async function deleteStatus(database: Pick<Database, 'transaction'>, actorId: string, projectId: string, statusId: string, moveTo?: string) {
  return database.transaction(async (transaction) => {
    if (!await begin(transaction, actorId, projectId)) return undefined
    const status = await findStatus(transaction, projectId, statusId)
    if (!status) return undefined

    const [held] = await transaction.select({ total: count() }).from(card).where(eq(card.statusId, status.id))
    const target = moveTo ? await findStatus(transaction, projectId, moveTo) : undefined
    if (moveTo && (!target || target.id === status.id)) throw new StatusRuleError('Choose another status of this project to move the cards to.')
    if (held?.total && !target) throw new StatusRuleError('Choose a status to move the cards to.')

    // Deleting the last status of a category is a category change to nothing; the target may take its place.
    if (target?.category !== status.category) await assertKeepsCategory(transaction, status, null)

    if (held?.total && target) {
      const events = await movedEvents(transaction, actorId, projectId, status, target)
      await transaction.update(card).set({ statusId: target.id, updatedAt: new Date() }).where(eq(card.statusId, status.id))
      await transaction.insert(domainEvent).values(events)
    }
    await replaceFromStatus(transaction, projectId, status.id, target?.id)
    await transaction.delete(projectStatus).where(eq(projectStatus.id, status.id))
    // Close the gap, so positions stay 1..n.
    const rest = await transaction.select({ id: projectStatus.id }).from(projectStatus)
      .where(eq(projectStatus.projectId, projectId)).orderBy(asc(projectStatus.position))
    await writeOrder(transaction, rest.map(row => row.id))
    return true
  })
}

async function writeOrder(transaction: Transaction, ids: string[]) {
  for (const [index, id] of ids.entries()) {
    await transaction.update(projectStatus).set({ position: index + 1 }).where(eq(projectStatus.id, id))
  }
}

/** Puts the statuses in the given order; `ids` must list every status of the project once. Undefined when not the owner's. */
export async function reorderStatuses(database: Pick<Database, 'transaction'>, actorId: string, projectId: string, ids: string[]) {
  return database.transaction(async (transaction) => {
    if (!await begin(transaction, actorId, projectId)) return undefined
    const current = await transaction.select({ id: projectStatus.id }).from(projectStatus).where(eq(projectStatus.projectId, projectId))
    if (ids.length !== current.length || new Set(ids).size !== ids.length || !ids.every(id => current.some(row => row.id === id))) {
      throw new StatusRuleError('List every status of the project once.')
    }
    await writeOrder(transaction, ids)
    return true
  })
}
