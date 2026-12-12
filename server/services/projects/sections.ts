import { randomUUID } from 'node:crypto'

import { and, asc, eq, gte, sql } from 'drizzle-orm'

import type { Database } from '#server/database'
import { domainEvent } from '#server/database/schema/domain-event'
import { project } from '#server/database/schema/project'
import { section } from '#server/database/schema/section'
import { sectionNameInputSchema, type SectionNameInput } from '#shared/contracts/section'
import { sectionCreatedEventSchema, sectionRenamedEventSchema } from '#shared/events/section'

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
