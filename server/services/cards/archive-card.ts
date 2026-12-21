import { randomUUID } from 'node:crypto'

import { and, eq, sql } from 'drizzle-orm'

import type { Database } from '#server/database'
import { card } from '#server/database/schema/card'
import { domainEvent } from '#server/database/schema/domain-event'
import { project } from '#server/database/schema/project'
import { assertProjectNotArchived } from '#server/services/projects/archive-project'
import { cardKeySchema } from '#shared/contracts/card'
import { cardArchivedEventSchema, cardRestoredEventSchema } from '#shared/events/card'
import { sectionPositions } from '../projects/sections'
import { moveCard } from './move-card'
import { CardNotFoundError } from './update-card'
import { cardColumns } from './card-status'

export class ArchivedCardError extends Error {
  constructor() {
    super('Card is archived')
    this.name = 'ArchivedCardError'
  }
}

export class CardNotArchivableError extends Error {
  constructor() {
    super('Only issues and epics can be archived')
    this.name = 'CardNotArchivableError'
  }
}

/** Archived cards are read-only: every change but restore and delete calls this first. */
export function assertNotArchived(found: { archivedAt: Date | null }) {
  if (found.archivedAt) throw new ArchivedCardError()
}

/**
 * Archives (on) or restores an issue with its tasks, or an epic (its issues stay as they are), under the project lock, with a card.archived or card.restored
 * event; a card already in that state is returned unchanged. An archived card keeps its section and rank, so a
 * restore puts it back where it was. When that section is gone (a completed sprint), it goes to the end of the
 * Inbox, except a done card, which stays in its past sprint like any other done card there.
 */
export async function setCardArchived(database: Pick<Database, 'transaction'>, actorId: string, key: string, on: boolean) {
  if (!cardKeySchema.safeParse(key).success) throw new CardNotFoundError()
  const separator = key.lastIndexOf('-')
  const prefix = key.slice(0, separator)
  const number = Number(key.slice(separator + 1))

  return database.transaction(async (transaction) => {
    const [ownedProject] = await transaction.select({ id: project.id }).from(project)
      .where(and(eq(project.ownerId, actorId), eq(project.prefix, prefix)))
      .limit(1)
    if (!ownedProject) throw new CardNotFoundError()

    await transaction.execute(sql`select pg_advisory_xact_lock(hashtext(${ownedProject.id}))`)
    await assertProjectNotArchived(transaction, ownedProject.id)

    const [existing] = await transaction.select(cardColumns).from(card)
      .where(and(eq(card.projectId, ownedProject.id), eq(card.number, number)))
      .limit(1)
      .for('update')
    if (!existing) throw new CardNotFoundError()
    if (existing.type === 'task') throw new CardNotArchivableError()
    if ((existing.archivedAt !== null) === on) return { ...existing, key }

    const now = new Date()
    const archivedAt = on ? now : null
    const [updated] = await transaction.update(card).set({ archivedAt, updatedAt: now })
      .where(eq(card.id, existing.id)).returning()
    const tasks = await transaction.update(card).set({ archivedAt, updatedAt: now })
      .where(and(eq(card.projectId, existing.projectId), eq(card.parentCardId, existing.id), eq(card.type, 'task')))
      .returning({ number: card.number })

    const base = { id: randomUUID(), version: 1, actorId, projectId: existing.projectId, aggregateType: 'card', aggregateId: existing.id, occurredAt: now } as const
    if (on) {
      const taskKeys = tasks.map(task => task.number).sort((a, b) => a - b).map(value => `${prefix}-${value}`)
      await transaction.insert(domainEvent).values(cardArchivedEventSchema.parse({
        ...base, type: 'card.archived', payload: { key, ...(taskKeys.length ? { taskKeys } : {}) }
      }))
      return { ...updated!, status: existing.status, statusName: existing.statusName, key }
    }

    // An epic is not in a section, and its issues stay where they are.
    if (existing.type === 'epic') {
      await transaction.insert(domainEvent).values(cardRestoredEventSchema.parse({
        ...base, type: 'card.restored', payload: { key, backlogSection: existing.backlogSection }
      }))
      return { ...updated!, status: existing.status, statusName: existing.statusName, key }
    }

    const open = (await sectionPositions(transaction, existing.projectId)).has(existing.backlogSection)
    const restored = open || existing.status === 'done'
      ? { ...updated!, status: existing.status, statusName: existing.statusName, key }
      : await moveCard(transaction, actorId, key, { backlogSection: 'inbox', beforeCardKey: null })
    await transaction.insert(domainEvent).values(cardRestoredEventSchema.parse({
      ...base, type: 'card.restored', payload: { key, backlogSection: restored.backlogSection }
    }))
    return restored
  })
}
