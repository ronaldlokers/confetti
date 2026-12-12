import { randomUUID } from 'node:crypto'

import { and, asc, eq, gte, inArray, sql } from 'drizzle-orm'

import type { Database } from '#server/database'
import { card } from '#server/database/schema/card'
import { domainEvent } from '#server/database/schema/domain-event'
import { project } from '#server/database/schema/project'
import { section } from '#server/database/schema/section'
import { BOARD_SECTION_KEY } from '#shared/constants/card'
import { moveSectionInputSchema, sectionNameInputSchema, type MoveSectionInput, type SectionNameInput } from '#shared/contracts/section'
import { sectionCreatedEventSchema, sectionMovedEventSchema, sectionRenamedEventSchema } from '#shared/events/section'

// Names and stored order of the sections every project starts with: the display order, top to bottom.
const DEFAULT_SECTIONS = [
  { key: 'ready', name: 'Ready' },
  { key: 'refined', name: 'Refined' },
  { key: 'inbox', name: 'Inbox' }
]

export class SectionNotFoundError extends Error {
  constructor() {
    super('Section not found in project')
    this.name = 'SectionNotFoundError'
  }
}

export class SectionPositionTargetNotFoundError extends Error {
  constructor() {
    super('Position target not found')
    this.name = 'SectionPositionTargetNotFoundError'
  }
}

export class SectionPinnedError extends Error {
  constructor() {
    super('The section that feeds the board stays at the top')
    this.name = 'SectionPinnedError'
  }
}

/** Gives a new project Ready, Refined and Inbox; call it in the transaction that inserts the project. */
export async function createDefaultSections(database: Pick<Database, 'insert'>, projectId: string) {
  await database.insert(section).values(
    DEFAULT_SECTIONS.map(({ key, name }, position) => ({ projectId, key, name, position }))
  )
}

/** The stored position of every section of the project by key; throws when a required key is not one of them. */
export async function sectionPositions(database: Pick<Database, 'select'>, projectId: string, ...required: string[]) {
  const rows = await database
    .select({ key: section.key, position: section.position })
    .from(section)
    .where(eq(section.projectId, projectId))
  const positions = new Map(rows.map(row => [row.key, row.position]))

  if (required.some(key => !positions.has(key))) throw new SectionNotFoundError()

  return positions
}

/** The sections of an owned project in order, or undefined when the project is not the owner's. */
export async function listSections(database: Pick<Database, 'select'>, projectId: string, ownerId: string) {
  const [owned] = await database
    .select({ id: project.id })
    .from(project)
    .where(and(eq(project.id, projectId), eq(project.ownerId, ownerId)))
    .limit(1)

  if (!owned) return undefined

  return database
    .select({ key: section.key, name: section.name, position: section.position })
    .from(section)
    .where(eq(section.projectId, projectId))
    .orderBy(asc(section.position))
}

const sectionColumns = { key: section.key, name: section.name, position: section.position }

/** Takes the project lock and checks ownership; false when the project is not the owner's. */
async function lockOwnedProject(transaction: Pick<Database, 'select' | 'execute'>, projectId: string, ownerId: string) {
  const [owned] = await transaction
    .select({ id: project.id })
    .from(project)
    .where(and(eq(project.id, projectId), eq(project.ownerId, ownerId)))
    .limit(1)
  if (!owned) return false

  // The same project lock the card moves take, so positions are not shifted by two requests at once.
  await transaction.execute(sql`select pg_advisory_xact_lock(hashtext(${projectId}))`)
  return true
}

/**
 * Adds an empty section just above Inbox (at the bottom when there is no Inbox), keyed by a fresh uuid, and
 * writes `section.created` in the same transaction. Undefined when the project is not the owner's.
 */
export async function addSection(database: Pick<Database, 'transaction'>, actorId: string, projectId: string, input: SectionNameInput) {
  const { name } = sectionNameInputSchema.parse(input)

  return database.transaction(async (transaction) => {
    if (!await lockOwnedProject(transaction, projectId, actorId)) return undefined

    const rows = await transaction.select({ key: section.key, position: section.position }).from(section).where(eq(section.projectId, projectId))
    const inbox = rows.find(row => row.key === 'inbox')
    const position = inbox?.position ?? Math.max(-1, ...rows.map(row => row.position)) + 1
    const key: string = randomUUID()

    await transaction.update(section)
      .set({ position: sql`${section.position} + 1` })
      .where(and(eq(section.projectId, projectId), gte(section.position, position)))
    await transaction.insert(section).values({ projectId, key, name, position })
    await transaction.insert(domainEvent).values(sectionCreatedEventSchema.parse({
      id: randomUUID(),
      type: 'section.created',
      version: 1,
      actorId,
      projectId,
      aggregateType: 'section',
      aggregateId: key,
      payload: { key, name },
      occurredAt: new Date()
    }))

    return { key, name, position }
  })
}

/**
 * Renames a section (the name only, never the key) and writes `section.renamed` in the same transaction.
 * Undefined when the project is not the owner's or has no such section. The same name again changes nothing.
 */
export async function renameSection(database: Pick<Database, 'transaction'>, actorId: string, projectId: string, key: string, input: SectionNameInput) {
  const { name } = sectionNameInputSchema.parse(input)

  return database.transaction(async (transaction) => {
    if (!await lockOwnedProject(transaction, projectId, actorId)) return undefined

    const [existing] = await transaction.select(sectionColumns).from(section)
      .where(and(eq(section.projectId, projectId), eq(section.key, key)))
      .limit(1)
    if (!existing) return undefined
    if (existing.name === name) return existing

    await transaction.update(section).set({ name }).where(and(eq(section.projectId, projectId), eq(section.key, key)))
    await transaction.insert(domainEvent).values(sectionRenamedEventSchema.parse({
      id: randomUUID(),
      type: 'section.renamed',
      version: 1,
      actorId,
      projectId,
      aggregateType: 'section',
      aggregateId: key,
      payload: { key, name, previousName: existing.name },
      occurredAt: new Date()
    }))

    return { ...existing, name }
  })
}

/**
 * Puts a section above `beforeKey` (at the bottom for null) and renumbers the positions 0..n-1. Card ranks are
 * project-wide and the card moves assume they run in section order, so the cards are renumbered to follow the
 * new order (the same rank values, handed out again; no card events, since no card moved within its section).
 * Writes `section.moved` in the same transaction, none when the order stays as it is.
 * Undefined when the project is not the owner's or has no such section; throws when `beforeKey` is unknown.
 * Returns the sections in their new order.
 */
export async function moveSection(database: Pick<Database, 'transaction'>, actorId: string, projectId: string, key: string, input: MoveSectionInput) {
  const { beforeKey } = moveSectionInputSchema.parse(input)

  return database.transaction(async (transaction) => {
    if (!await lockOwnedProject(transaction, projectId, actorId)) return undefined

    const sections = await transaction.select(sectionColumns).from(section)
      .where(eq(section.projectId, projectId))
      .orderBy(asc(section.position))
    const moved = sections.find(item => item.key === key)
    if (!moved) return undefined
    // The section that feeds the board stays on top: it cannot move, and nothing goes above it.
    if (key === BOARD_SECTION_KEY || beforeKey === BOARD_SECTION_KEY) throw new SectionPinnedError()
    if (beforeKey !== null && (beforeKey === key || !sections.some(item => item.key === beforeKey))) {
      throw new SectionPositionTargetNotFoundError()
    }

    const others = sections.filter(item => item.key !== key)
    const index = beforeKey === null ? others.length : others.findIndex(item => item.key === beforeKey)
    const ordered = [...others.slice(0, index), moved, ...others.slice(index)].map((item, position) => ({ ...item, position }))
    const changed = ordered.filter((item, position) => item.position !== sections[position]!.position || item.key !== sections[position]!.key)
    if (!changed.length) return ordered

    const positions = sql.join(ordered.map(item => sql`when ${section.key} = ${item.key} then cast(${item.position} as integer)`), sql.raw(' '))
    await transaction.update(section)
      .set({ position: sql`case ${positions} end` })
      .where(eq(section.projectId, projectId))

    const positionOf = new Map(ordered.map(item => [item.key, item.position]))
    const cards = await transaction.select({ id: card.id, rank: card.rank, backlogSection: card.backlogSection })
      .from(card).where(eq(card.projectId, projectId)).orderBy(asc(card.rank))
    const slots = cards.map(item => item.rank)
    // Stable: cards of one section keep their order.
    const renumbered = cards.toSorted((a, b) => positionOf.get(a.backlogSection)! - positionOf.get(b.backlogSection)!)
      .map((item, index) => ({ id: item.id, previousRank: item.rank, rank: slots[index]! }))
      .filter(item => item.previousRank !== item.rank)

    if (renumbered.length) {
      // Ranks are unique per project: lift the changed ones out of the way first.
      const offset = cards.length + Math.max(...slots)
      const ids = renumbered.map(item => item.id)
      await transaction.execute(sql`update ${card} set "rank" = "rank" + ${offset} where ${inArray(card.id, ids)}`)
      const ranks = sql.join(renumbered.map(item => sql`when ${card.id} = ${item.id} then ${item.rank}`), sql.raw(' '))
      await transaction.execute(sql`update ${card} set "rank" = case ${ranks} else "rank" end where ${inArray(card.id, ids)}`)
    }

    await transaction.insert(domainEvent).values(sectionMovedEventSchema.parse({
      id: randomUUID(),
      type: 'section.moved',
      version: 1,
      actorId,
      projectId,
      aggregateType: 'section',
      aggregateId: key,
      payload: { key, name: moved.name, previousPosition: moved.position, position: positionOf.get(key)! },
      occurredAt: new Date()
    }))

    return ordered
  })
}
