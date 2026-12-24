import { randomUUID } from 'node:crypto'

import { and, asc, eq, inArray, sql } from 'drizzle-orm'

import { assertUnblocked } from './card-links'
import type { Database } from '#server/database'
import { card } from '#server/database/schema/card'
import { domainEvent } from '#server/database/schema/domain-event'
import { project } from '#server/database/schema/project'
import { requireProjectRole } from '#server/services/projects/project-access'
import { assertProjectNotArchived } from '#server/services/projects/archive-project'
import type { MoveCardInput } from '#shared/contracts/card'
import { moveCardSchema } from '#shared/contracts/card'
import { cardMovedEventSchema, cardUpdatedEventSchema } from '#shared/events/card'
import { SectionNotFoundError, sectionPositions } from '../projects/sections'
import { assertNotArchived } from './archive-card'
import { cardColumns, resolveStatus, withStatus } from './card-status'
import { notifyCardChange } from './notify'

type TransactionalDatabase = Pick<Database, 'transaction'>

export class CardNotFoundError extends Error {
  constructor() {
    super('Card not found')
    this.name = 'CardNotFoundError'
  }
}

export class CardPositionTargetNotFoundError extends Error {
  constructor() {
    super('Position target not found')
    this.name = 'CardPositionTargetNotFoundError'
  }
}

export async function moveCard(
  database: TransactionalDatabase,
  actorId: string,
  key: string,
  input: MoveCardInput
) {
  const values = moveCardSchema.parse(input)
  const separator = key.lastIndexOf('-')
  const prefix = key.slice(0, separator)
  const number = Number(key.slice(separator + 1))

  return database.transaction(async (transaction) => {
    if (!await requireProjectRole(transaction, actorId, { prefix }, 'member')) throw new CardNotFoundError()
    const [existing] = await transaction
      .select({ card, prefix: project.prefix })
      .from(card)
      .innerJoin(project, eq(card.projectId, project.id))
      .where(and(
        eq(project.prefix, prefix),
        eq(card.number, number),
        eq(card.type, 'issue')
      ))
      .limit(1)

    if (!existing) {
      throw new CardNotFoundError()
    }

    assertNotArchived(existing.card)
    await assertProjectNotArchived(transaction, existing.card.projectId)

    await transaction.execute(
      sql`select pg_advisory_xact_lock(hashtext(${existing.card.projectId}))`
    )

    const projectCards = await transaction
      .select(cardColumns)
      .from(card)
      .where(eq(card.projectId, existing.card.projectId))
      .orderBy(asc(card.rank))
    const movedIndex = projectCards.findIndex(item => item.id === existing.card.id)

    if (movedIndex < 0) {
      throw new CardNotFoundError()
    }

    const rankSlots = projectCards.map(item => item.rank)
    const [moved] = projectCards.splice(movedIndex, 1)

    if (!moved) {
      throw new CardNotFoundError()
    }

    const status = values.status === undefined ? undefined : await resolveStatus(transaction, moved.projectId, values.status)
    await assertUnblocked(transaction, moved, status?.category)
    const positions = await sectionPositions(transaction, moved.projectId)
    if (!positions.has(moved.backlogSection)) {
      // A past sprint keeps its done cards until reopened, including through the position endpoint.
      if (moved.status === 'done' && (!status || status.category === 'done')) throw new SectionNotFoundError()
      values.backlogSection = 'inbox'
      values.beforeCardKey = null
    }
    if (!positions.has(values.backlogSection)) throw new SectionNotFoundError()

    let insertionIndex: number

    if (values.beforeCardKey) {
      const beforeSeparator = values.beforeCardKey.lastIndexOf('-')
      const beforePrefix = values.beforeCardKey.slice(0, beforeSeparator)
      const beforeNumber = Number(values.beforeCardKey.slice(beforeSeparator + 1))
      insertionIndex = projectCards.findIndex(item =>
        beforePrefix === prefix
        && item.number === beforeNumber
        && item.type === 'issue'
        && item.backlogSection === values.backlogSection
      )

      if (insertionIndex < 0) {
        throw new CardPositionTargetNotFoundError()
      }
    } else {
      const lastSectionIndex = projectCards.findLastIndex(
        item => item.type === 'issue' && item.backlogSection === values.backlogSection
      )
      insertionIndex = lastSectionIndex < 0 ? projectCards.length : lastSectionIndex + 1
    }

    projectCards.splice(insertionIndex, 0, moved)

    const sectionChanged = moved.backlogSection !== values.backlogSection
    const positionChanged = movedIndex !== insertionIndex
    const statusChanged = status !== undefined && moved.statusId !== status.id

    if (!positionChanged && !sectionChanged && !statusChanged) {
      return { ...moved, key }
    }

    const changedRanks = positionChanged
      ? projectCards
          .map((item, index) => ({ id: item.id, previousRank: item.rank, rank: rankSlots[index]! }))
          .filter(item => item.previousRank !== item.rank)
      : []
    const newRank = rankSlots[insertionIndex]!

    if (changedRanks.length) {
      const offset = projectCards.length + Math.max(...projectCards.map(item => item.rank))
      const changedIds = changedRanks.map(item => item.id)

      await transaction.execute(sql`
        update ${card}
        set "rank" = "rank" + ${offset}
        where ${inArray(card.id, changedIds)}
      `)
      const newRanks = sql.join(
        changedRanks.map(changed => sql`when ${card.id} = ${changed.id} then ${changed.rank}`),
        sql.raw(' ')
      )

      await transaction.execute(sql`
        update ${card}
        set "rank" = case ${newRanks} else "rank" end
        where ${inArray(card.id, changedIds)}
      `)
    }

    const now = new Date()
    const [updatedRow] = await transaction
      .update(card)
      .set({
        backlogSection: values.backlogSection,
        rank: newRank,
        ...(status === undefined ? {} : { statusId: status.id }),
        updatedAt: now
      })
      .where(eq(card.id, moved.id))
      .returning()

    if (!updatedRow) {
      throw new CardNotFoundError()
    }
    const updated = await withStatus(transaction, updatedRow)

    if (positionChanged || sectionChanged) {
      const event = cardMovedEventSchema.parse({
        id: randomUUID(),
        type: 'card.moved',
        version: 1,
        actorId,
        projectId: moved.projectId,
        aggregateType: 'card',
        aggregateId: moved.id,
        payload: {
          key,
          previousBacklogSection: moved.backlogSection,
          backlogSection: updated.backlogSection,
          previousRank: moved.rank,
          rank: updated.rank
        },
        occurredAt: now
      })
      await transaction.insert(domainEvent).values(event)
    }

    if (statusChanged) {
      const event = cardUpdatedEventSchema.parse({
        id: randomUUID(),
        type: 'card.updated',
        version: 1,
        actorId,
        projectId: moved.projectId,
        aggregateType: 'card',
        aggregateId: moved.id,
        payload: {
          key,
          previous: { status: moved.status, statusId: moved.statusId, statusName: moved.statusName },
          changes: { status: updated.status, statusId: updated.statusId, statusName: updated.statusName }
        },
        occurredAt: now
      })
      await transaction.insert(domainEvent).values(event)
      await notifyCardChange(transaction, moved.id, [event])
    }

    return { ...updated, key }
  })
}
