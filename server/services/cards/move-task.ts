import { randomUUID } from 'node:crypto'

import { and, asc, eq, inArray, max, sql } from 'drizzle-orm'

import type { Database } from '#server/database'
import { card } from '#server/database/schema/card'
import { domainEvent } from '#server/database/schema/domain-event'
import { project } from '#server/database/schema/project'
import { requireProjectRole } from '#server/services/projects/project-access'
import { assertProjectNotArchived } from '#server/services/projects/archive-project'
import type { MoveTaskInput } from '#shared/contracts/card'
import { moveTaskSchema } from '#shared/contracts/card'
import { cardMovedEventSchema } from '#shared/events/card'
import { assertNotArchived } from './archive-card'
import { cardColumns, withStatus } from './card-status'

type TransactionalDatabase = Pick<Database, 'transaction'>

export class TaskNotFoundError extends Error {
  constructor() {
    super('Task not found')
    this.name = 'TaskNotFoundError'
  }
}

export class TaskPositionTargetNotFoundError extends Error {
  constructor() {
    super('Task position target not found')
    this.name = 'TaskPositionTargetNotFoundError'
  }
}

export async function moveTask(
  database: TransactionalDatabase,
  actorId: string,
  key: string,
  input: MoveTaskInput
) {
  const values = moveTaskSchema.parse(input)
  const separator = key.lastIndexOf('-')
  const prefix = key.slice(0, separator)
  const number = Number(key.slice(separator + 1))

  return database.transaction(async (transaction) => {
    if (!await requireProjectRole(transaction, actorId, { prefix }, 'member')) throw new TaskNotFoundError()
    const [existing] = await transaction
      .select({ id: card.id, projectId: card.projectId, parentId: card.parentCardId, archivedAt: card.archivedAt })
      .from(card)
      .innerJoin(project, eq(card.projectId, project.id))
      .where(and(
        eq(project.prefix, prefix),
        eq(card.number, number),
        eq(card.type, 'task')
      ))
      .limit(1)
    if (!existing?.parentId) throw new TaskNotFoundError()
    assertNotArchived(existing)
    await assertProjectNotArchived(transaction, existing.projectId)

    await transaction.execute(sql`select pg_advisory_xact_lock(hashtext(${existing.projectId}))`)

    const siblings = await transaction
      .select(cardColumns)
      .from(card)
      .where(and(eq(card.projectId, existing.projectId), eq(card.parentCardId, existing.parentId)))
      .orderBy(asc(card.rank))
      .for('update')
    const ranks = siblings.map(item => item.rank)
    const currentIndex = siblings.findIndex(item => item.id === existing.id)
    if (currentIndex < 0) throw new TaskNotFoundError()
    const [moved] = siblings.splice(currentIndex, 1)
    if (!moved) throw new TaskNotFoundError()

    const insertionIndex = values.beforeTaskKey
      ? siblings.findIndex(item => `${prefix}-${item.number}` === values.beforeTaskKey)
      : siblings.length
    if (insertionIndex < 0) throw new TaskPositionTargetNotFoundError()
    siblings.splice(insertionIndex, 0, moved)

    // Reuse only the siblings' existing rank slots so other cards never move.
    const changed = siblings.flatMap((item, index) => {
      const rank = ranks[index]!
      return rank === item.rank ? [] : [{ id: item.id, rank }]
    })
    if (!changed.length) return { ...moved, key }

    const [projectRanks] = await transaction.select({ highest: max(card.rank) })
      .from(card)
      .where(eq(card.projectId, existing.projectId))
    const temporaryStart = (projectRanks?.highest ?? 0) + 1
    const changedIds = changed.map(item => item.id)
    const rankCase = (getRank: (item: (typeof changed)[number], index: number) => number) => sql<number>`case ${sql.join(
      changed.map((item, index) => sql`when ${card.id} = ${item.id} then ${getRank(item, index)}::integer`),
      sql` `
    )} else ${card.rank} end`
    // Stage above the project's highest rank to avoid transient uniqueness conflicts.
    await transaction.update(card)
      .set({ rank: rankCase((_, index) => temporaryStart + index), updatedAt: card.updatedAt })
      .where(inArray(card.id, changedIds))
    await transaction.update(card)
      .set({ rank: rankCase(item => item.rank), updatedAt: card.updatedAt })
      .where(inArray(card.id, changedIds))

    const now = new Date()
    const [updatedRow] = await transaction
      .update(card)
      .set({ updatedAt: now })
      .where(eq(card.id, moved.id))
      .returning()
    if (!updatedRow) throw new TaskNotFoundError()
    const updated = await withStatus(transaction, updatedRow)
    await transaction.insert(domainEvent).values(cardMovedEventSchema.parse({
      id: randomUUID(),
      type: 'card.moved',
      version: 1,
      actorId,
      projectId: updated.projectId,
      aggregateType: 'card',
      aggregateId: updated.id,
      payload: {
        key, title: updated.title, parentCardId: existing.parentId,
        previousBacklogSection: moved.backlogSection, backlogSection: updated.backlogSection,
        previousRank: moved.rank, rank: updated.rank,
        previousPosition: currentIndex + 1, position: insertionIndex + 1
      },
      occurredAt: now
    }))
    return { ...updated, key }
  })
}
