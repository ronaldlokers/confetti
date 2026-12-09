import { randomUUID } from 'node:crypto'

import { and, asc, eq, inArray, sql } from 'drizzle-orm'

import type { Database } from '#server/database'
import { card } from '#server/database/schema/card'
import { domainEvent } from '#server/database/schema/domain-event'
import { project } from '#server/database/schema/project'
import { CARD_BACKLOG_SECTIONS } from '#shared/constants/card'
import type { MoveBacklogCardsInput } from '#shared/contracts/card'
import { moveBacklogCardsSchema } from '#shared/contracts/card'
import { cardMovedEventSchema } from '#shared/events/card'

type TransactionalDatabase = Pick<Database, 'transaction'>

export class BacklogCardsNotFoundError extends Error {
  constructor() {
    super('Project or cards not found')
    this.name = 'BacklogCardsNotFoundError'
  }
}

export class BacklogCardsConflictError extends Error {
  constructor() {
    super('Backlog changed before the cards could be moved')
    this.name = 'BacklogCardsConflictError'
  }
}

export async function moveBacklogCards(
  database: TransactionalDatabase,
  actorId: string,
  projectId: string,
  input: MoveBacklogCardsInput
) {
  const values = moveBacklogCardsSchema.parse(input)
  const fromIndex = CARD_BACKLOG_SECTIONS.indexOf(values.fromSection)
  const toIndex = CARD_BACKLOG_SECTIONS.indexOf(values.toSection)

  return database.transaction(async (transaction) => {
    const [ownedProject] = await transaction
      .select({ prefix: project.prefix })
      .from(project)
      .where(and(eq(project.id, projectId), eq(project.ownerId, actorId)))
      .limit(1)

    if (!ownedProject) {
      throw new BacklogCardsNotFoundError()
    }

    if (fromIndex === toIndex) {
      throw new BacklogCardsConflictError()
    }

    await transaction.execute(sql`select pg_advisory_xact_lock(hashtext(${projectId}))`)

    const projectCards = await transaction
      .select()
      .from(card)
      .where(eq(card.projectId, projectId))
      .orderBy(asc(card.rank))
    const keyFor = (item: typeof card.$inferSelect) => `${ownedProject.prefix}-${item.number}`
    const cardsByKey = new Map(projectCards.filter(item => item.type === 'issue').map(item => [keyFor(item), item]))
    const selectedCards = values.cardKeys.map(key => cardsByKey.get(key))

    if (selectedCards.some(item => !item)) {
      throw new BacklogCardsNotFoundError()
    }

    const movedCards = selectedCards.filter(item => item !== undefined)
    const isSourceSection = (section: typeof values.fromSection) => {
      const sectionIndex = CARD_BACKLOG_SECTIONS.indexOf(section)
      return toIndex > fromIndex
        ? sectionIndex <= fromIndex
        : sectionIndex >= fromIndex
    }

    if (movedCards.some(item =>
      item.status === 'done' || !isSourceSection(item.backlogSection)
    )) {
      throw new BacklogCardsConflictError()
    }

    const sourceCards = projectCards.filter(item =>
      item.type === 'issue' && item.status !== 'done' && isSourceSection(item.backlogSection)
    )
    const expectedCards = toIndex > fromIndex
      ? sourceCards.slice(0, movedCards.length)
      : sourceCards.slice(-movedCards.length)

    if (expectedCards.length !== movedCards.length
      || expectedCards.some((item, index) => item.id !== movedCards[index]?.id)) {
      throw new BacklogCardsConflictError()
    }

    const movedIds = new Set(movedCards.map(item => item.id))
    const reorderedCards = projectCards.filter(item => !movedIds.has(item.id))
    const targetCards = reorderedCards.filter(item =>
      item.type === 'issue' && item.status !== 'done' && item.backlogSection === values.toSection
    )
    let insertionIndex: number

    if (targetCards.length) {
      const target = toIndex > fromIndex ? targetCards.at(-1) : targetCards[0]
      const targetIndex = reorderedCards.findIndex(item => item.id === target?.id)
      insertionIndex = toIndex > fromIndex ? targetIndex + 1 : targetIndex
    } else {
      insertionIndex = reorderedCards.findIndex(item =>
        item.type === 'issue' && item.status !== 'done'
        && CARD_BACKLOG_SECTIONS.indexOf(item.backlogSection) < toIndex
      )

      if (insertionIndex < 0) insertionIndex = reorderedCards.length
    }

    reorderedCards.splice(insertionIndex, 0, ...movedCards)

    const changedRanks = reorderedCards
      .map((item, index) => ({ id: item.id, previousRank: item.rank, rank: index + 1 }))
      .filter(item => item.previousRank !== item.rank)

    if (changedRanks.length) {
      const offset = reorderedCards.length + Math.max(...reorderedCards.map(item => item.rank))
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
    const updatedCards = await transaction
      .update(card)
      .set({ backlogSection: values.toSection, updatedAt: now })
      .where(inArray(card.id, [...movedIds]))
      .returning()

    if (updatedCards.length !== movedCards.length) {
      throw new BacklogCardsNotFoundError()
    }

    const updatedById = new Map(updatedCards.map(item => [item.id, item]))
    const events = movedCards.map((previous) => {
      const updated = updatedById.get(previous.id)

      if (!updated) throw new BacklogCardsNotFoundError()

      return cardMovedEventSchema.parse({
        id: randomUUID(),
        type: 'card.moved',
        version: 1,
        actorId,
        projectId,
        aggregateType: 'card',
        aggregateId: previous.id,
        payload: {
          key: keyFor(previous),
          previousBacklogSection: previous.backlogSection,
          backlogSection: updated.backlogSection,
          previousRank: previous.rank,
          rank: updated.rank
        },
        occurredAt: now
      })
    })

    await transaction.insert(domainEvent).values(events)

    return movedCards.map(previous => ({
      ...updatedById.get(previous.id)!,
      key: keyFor(previous)
    }))
  })
}
