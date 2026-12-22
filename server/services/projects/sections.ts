import { randomUUID } from 'node:crypto'

import { and, asc, eq, gte, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm'

import { dayKey } from '../../../app/utils/format-date'
import type { Database } from '#server/database'
import { card } from '#server/database/schema/card'
import { domainEvent } from '#server/database/schema/domain-event'
import { project } from '#server/database/schema/project'
import { requireProjectRole } from '#server/services/projects/project-access'
import { ArchivedProjectError } from '#server/services/projects/archive-project'
import { section } from '#server/database/schema/section'
import type { ProjectMemberRole, ProjectMode } from '#shared/constants/project'
import type { BoardSectionInput, ProjectModeInput } from '#shared/contracts/project'
import { boardSectionInputSchema, projectModeInputSchema } from '#shared/contracts/project'
import { startSprintInputSchema, type StartSprintInput, closeSectionInputSchema, moveSectionInputSchema, sectionCreateInputSchema, sectionNameInputSchema, sectionTypeInputSchema, type CloseSectionInput, type MoveSectionInput, type SectionCreateInput, type SectionNameInput, type SectionTypeInput } from '#shared/contracts/section'
import { cardMovedEventSchema } from '#shared/events/card'
import { projectBoardSectionChangedEventSchema, projectModeChangedEventSchema } from '#shared/events/project'
import { sprintCompletedEventSchema, sprintStartedEventSchema, sectionCreatedEventSchema, sectionDeletedEventSchema, sectionMovedEventSchema, sectionRenamedEventSchema, sectionTypeChangedEventSchema } from '#shared/events/section'
import { cardColumns } from '#server/services/cards/card-status'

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

export class SectionProtectedError extends Error {
  constructor(feedsBoard: boolean) {
    super(feedsBoard ? 'The section that feeds the board can\'t be deleted' : 'Inbox can\'t be deleted')
    this.name = 'SectionProtectedError'
  }
}

/** The request does not fit the project's way of working or the section's type (sprints in kanban, Inbox as a sprint, ...). */
export class SprintRuleError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SprintRuleError'
  }
}

export class SectionDestinationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SectionDestinationError'
  }
}

/** Gives a new project Ready, Refined and Inbox; call it in the transaction that inserts the project. */
export async function createDefaultSections(database: Pick<Database, 'insert'>, projectId: string) {
  await database.insert(section).values(
    DEFAULT_SECTIONS.map(({ key, name }, position) => ({ projectId, key, name, position }))
  )
}

const openSection = and(isNull(section.deletedAt), sql`${section.sprintState} is distinct from 'completed'`)

/** The stored position of every section of the project by key; throws when a required key is not one of them. */
export async function sectionPositions(database: Pick<Database, 'select'>, projectId: string, ...required: string[]) {
  const rows = await database
    .select({ key: section.key, position: section.position })
    .from(section)
    .where(and(eq(section.projectId, projectId), openSection))
  const positions = new Map(rows.map(row => [row.key, row.position]))

  if (required.some(key => !positions.has(key))) throw new SectionNotFoundError()

  return positions
}

/** The sections of an owned project in order, or undefined when the project is not the owner's. */
export async function listSections(database: Pick<Database, 'select'>, projectId: string, ownerId: string) {
  if (!await requireProjectRole(database, ownerId, { id: projectId }, 'viewer')) return undefined

  return database
    .select(sectionColumns)
    .from(section)
    .where(and(eq(section.projectId, projectId), openSection))
    .orderBy(asc(section.position))
}

/** The stored feed section and the way of working of a project; the one place outside the services' own lock that reads them. */
export async function boardSettingsOf(database: Pick<Database, 'select'>, projectId: string) {
  const [row] = await database.select({ key: project.boardSectionKey, mode: project.mode }).from(project).where(eq(project.id, projectId)).limit(1)
  return row
}

const sectionColumns = { key: section.key, name: section.name, position: section.position, type: section.type, sprintState: section.sprintState, startDate: section.startDate, endDate: section.endDate }

/** The names of deleted sections and past sprints, so history can still say where cards used to be. */
export async function listDeletedSections(database: Pick<Database, 'select'>, projectId: string) {
  const rows = await database
    .select({ key: section.key, name: section.name, state: section.sprintState })
    .from(section)
    .where(and(eq(section.projectId, projectId), or(isNotNull(section.deletedAt), eq(section.sprintState, 'completed'))))
  return rows.map(({ key, name, state }) => state === 'completed' ? { key, name, completed: true } : { key, name })
}

/**
 * Takes the project lock and checks ownership; undefined when the project is not the owner's. Else the way of
 * working, the stored feed section, and `feedKey`: the section that feeds the board right now, which is pinned on top
 * and cannot be deleted. In kanban that is the stored one; in sprint mode it is the active sprint, none when no sprint runs.
 */
async function lockOwnedProject(transaction: Pick<Database, 'select' | 'execute'>, projectId: string, ownerId: string, minimum: ProjectMemberRole = 'member') {
  // Read the mode and board key only after any pending settings change commits.
  await transaction.execute(sql`select pg_advisory_xact_lock(hashtext(${projectId}))`)
  if (!await requireProjectRole(transaction, ownerId, { id: projectId }, minimum)) return undefined
  const [owned] = await transaction
    .select({ boardSectionKey: project.boardSectionKey, mode: project.mode, archivedAt: project.archivedAt })
    .from(project)
    .where(eq(project.id, projectId))
    .limit(1)
  if (!owned) return undefined
  if (owned.archivedAt) throw new ArchivedProjectError()

  const { archivedAt: _archivedAt, ...settings } = owned
  if (owned.mode === 'kanban') return { ...settings, feedKey: owned.boardSectionKey as string | null }

  const [active] = await transaction.select({ key: section.key }).from(section)
    .where(and(eq(section.projectId, projectId), openSection, eq(section.sprintState, 'active')))
    .limit(1)
  return { ...settings, feedKey: active?.key ?? null }
}

/**
 * Adds an empty section just above Inbox (at the bottom when there is no Inbox), keyed by a fresh uuid, and
 * writes `section.created` in the same transaction. Undefined when the project is not the owner's.
 */
export async function addSection(database: Pick<Database, 'transaction'>, actorId: string, projectId: string, input: SectionCreateInput) {
  const { name, type = 'list' } = sectionCreateInputSchema.parse(input)

  return database.transaction(async (transaction) => {
    const owned = await lockOwnedProject(transaction, projectId, actorId)
    if (!owned) return undefined
    if (type === 'sprint' && owned.mode !== 'sprints') throw new SprintRuleError('Sprints need a project in sprint mode')

    const rows = await transaction.select({ key: section.key, position: section.position }).from(section).where(and(eq(section.projectId, projectId), openSection))
    const inbox = rows.find(row => row.key === 'inbox')
    const position = inbox?.position ?? Math.max(-1, ...rows.map(row => row.position)) + 1
    const key: string = randomUUID()

    await transaction.update(section)
      .set({ position: sql`${section.position} + 1` })
      .where(and(eq(section.projectId, projectId), openSection, gte(section.position, position)))
    const sprintState = type === 'sprint' ? 'planned' as const : null
    await transaction.insert(section).values({ projectId, key, name, position, type, sprintState })
    await transaction.insert(domainEvent).values(sectionCreatedEventSchema.parse({
      id: randomUUID(),
      type: 'section.created',
      version: 1,
      actorId,
      projectId,
      aggregateType: 'section',
      aggregateId: key,
      payload: { key, name, ...(type === 'sprint' ? { type } : {}) },
      occurredAt: new Date()
    }))

    return { key, name, position, type, sprintState, startDate: null, endDate: null }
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
      .where(and(eq(section.projectId, projectId), eq(section.key, key), openSection))
      .limit(1)
    if (!existing) return undefined
    if (existing.name === name) return existing

    await transaction.update(section).set({ name }).where(and(eq(section.projectId, projectId), eq(section.key, key), openSection))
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
    const owned = await lockOwnedProject(transaction, projectId, actorId)
    if (!owned) return undefined

    return moveLockedSection(transaction, actorId, projectId, key, beforeKey, owned.feedKey)
  })
}

type LockedTransaction = Parameters<Parameters<Database['transaction']>[0]>[0]

/** moveSection's work, inside a transaction that holds the project lock; `pinnedKey` is the feed section (null: none is pinned). */
async function moveLockedSection(transaction: LockedTransaction, actorId: string, projectId: string, key: string, beforeKey: string | null, pinnedKey: string | null) {
  const sections = await transaction.select(sectionColumns).from(section)
    .where(and(eq(section.projectId, projectId), openSection))
    .orderBy(asc(section.position))
  const moved = sections.find(item => item.key === key)
  if (!moved) return undefined
  // The section that feeds the board stays on top: it cannot move, and nothing goes above it.
  if (pinnedKey !== null && (key === pinnedKey || beforeKey === pinnedKey)) throw new SectionPinnedError()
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
    .where(and(eq(section.projectId, projectId), openSection))

  const positionOf = new Map(ordered.map(item => [item.key, item.position]))
  const cards = await transaction.select({ id: card.id, rank: card.rank, backlogSection: card.backlogSection })
    .from(card).where(eq(card.projectId, projectId)).orderBy(asc(card.rank))
  const slots = cards.map(item => item.rank)
  // Stable: cards of one section keep their order.
  const renumbered = cards.toSorted((a, b) => (positionOf.get(a.backlogSection) ?? ordered.length) - (positionOf.get(b.backlogSection) ?? ordered.length))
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
}

/**
 * Makes `sectionKey` the section that feeds the board: sets it on the project, moves that section to the top
 * (the others keep their order; card ranks follow, with `section.moved`) and writes `project.board_section_changed`,
 * all in one transaction under the project lock. The same key again changes nothing.
 * Undefined when the project is not the owner's; throws SectionNotFoundError for an unknown or deleted section.
 */
export async function setBoardSection(database: Pick<Database, 'transaction'>, actorId: string, projectId: string, input: BoardSectionInput) {
  const { sectionKey } = boardSectionInputSchema.parse(input)

  return database.transaction(async (transaction) => {
    const owned = await lockOwnedProject(transaction, projectId, actorId, 'owner')
    if (!owned) return undefined
    if (owned.mode !== 'kanban') throw new SprintRuleError('In sprint mode the active sprint feeds the board')

    const sections = await transaction.select(sectionColumns).from(section)
      .where(and(eq(section.projectId, projectId), openSection))
      .orderBy(asc(section.position))
    const target = sections.find(item => item.key === sectionKey)
    if (!target) throw new SectionNotFoundError()
    if (sectionKey === owned.boardSectionKey) return { boardSectionKey: sectionKey, items: sections }

    const previous = sections.find(item => item.key === owned.boardSectionKey)
    await transaction.update(project).set({ boardSectionKey: sectionKey }).where(eq(project.id, projectId))
    // Nothing is pinned during the move: the old feed section is the one that has to make room.
    const items = sections[0]!.key === sectionKey ? sections : await moveLockedSection(transaction, actorId, projectId, sectionKey, sections[0]!.key, null)
    await transaction.insert(domainEvent).values(projectBoardSectionChangedEventSchema.parse({
      id: randomUUID(),
      type: 'project.board_section_changed',
      version: 1,
      actorId,
      projectId,
      aggregateType: 'project',
      aggregateId: projectId,
      payload: { previousKey: owned.boardSectionKey, previousName: previous?.name ?? owned.boardSectionKey, key: sectionKey, name: target.name },
      occurredAt: new Date()
    }))

    return { boardSectionKey: sectionKey, items: items! }
  })
}

/**
 * Deletes a section without losing its cards: every card in it (done ones, tasks and epics too) goes to the end
 * of `destinationKey`, in their existing relative order, and the section row stays with `deleted_at` set so the
 * activity history can still name it. Card ranks are handed out again in section order (the same rank values,
 * as in moveSection), the remaining sections are renumbered 0..n-1, each moved card gets a `card.moved` event
 * and the section a `section.deleted` event, all in one transaction under the project lock.
 * Undefined when the project is not the owner's or has no such section. Throws SectionProtectedError for Inbox
 * and the section that feeds the board, SectionDestinationError for a missing or unusable destination.
 */
export async function deleteSection(database: Pick<Database, 'transaction'>, actorId: string, projectId: string, key: string, input: CloseSectionInput) {
  return closeSection(database, actorId, projectId, key, input, 'delete')
}

export async function completeSprint(database: Pick<Database, 'transaction'>, actorId: string, projectId: string, key: string, input: CloseSectionInput) {
  return closeSection(database, actorId, projectId, key, input, 'complete')
}

async function closeSection(database: Pick<Database, 'transaction'>, actorId: string, projectId: string, key: string, input: CloseSectionInput, action: 'complete' | 'delete') {
  const completing = action === 'complete'
  const { destinationKey } = closeSectionInputSchema.parse(input)

  return database.transaction(async (transaction) => {
    const owned = await lockOwnedProject(transaction, projectId, actorId)
    if (!owned) return undefined

    const sections = await transaction.select(sectionColumns).from(section)
      .where(and(eq(section.projectId, projectId), openSection))
      .orderBy(asc(section.position))
    const closing = sections.find(item => item.key === key)
    if (!closing) return undefined
    if (completing) {
      if (owned.mode !== 'sprints' || closing.sprintState !== 'active') throw new SprintRuleError('Only the active sprint can be completed')
    } else if (key === owned.feedKey || key === 'inbox') {
      throw new SectionProtectedError(key === owned.feedKey)
    }

    const [prefixRow] = await transaction.select({ prefix: project.prefix }).from(project).where(eq(project.id, projectId)).limit(1)
    const cards = await transaction.select(cardColumns).from(card).where(eq(card.projectId, projectId)).orderBy(asc(card.rank))
    const held = cards.filter(item => item.backlogSection === key && (!completing || (item.type === 'issue' && item.status !== 'done' && item.archivedAt === null)))
    const destination = destinationKey === undefined ? undefined : sections.find(item => item.key === destinationKey)

    if (held.length && destinationKey === undefined) throw new SectionDestinationError('Choose a section to move the cards to')
    if (destinationKey !== undefined && (destinationKey === key || !destination)) throw new SectionDestinationError('Destination section not found')

    const remaining = sections.filter(item => item.key !== key).map((item, position) => ({ ...item, position }))
    const positionOf = new Map(remaining.map(item => [item.key, item.position]))
    const now = new Date()

    await transaction.update(section)
      .set(completing ? { sprintState: 'completed', completedAt: now } : { deletedAt: now })
      .where(and(eq(section.projectId, projectId), eq(section.key, key)))
    const positions = sql.join(remaining.map(item => sql`when ${section.key} = ${item.key} then cast(${item.position} as integer)`), sql.raw(' '))
    if (remaining.length) {
      await transaction.update(section)
        .set({ position: sql`case ${positions} else ${section.position} end` })
        .where(and(eq(section.projectId, projectId), openSection))
    }

    if (held.length) {
      const heldIds = new Set(held.map(item => item.id))
      // Completed sprints sort after the backlog. Carryover goes first, cards from deleted sections go last.
      const slots = cards.map(item => item.rank)
      const sectionOf = (item: (typeof cards)[number]) => heldIds.has(item.id) ? destinationKey! : item.backlogSection
      const position = (item: (typeof cards)[number]) => positionOf.get(sectionOf(item)) ?? remaining.length
      const ordered = cards.toSorted((a, b) => position(a) - position(b)
        || (completing ? -1 : 1) * (Number(heldIds.has(a.id)) - Number(heldIds.has(b.id))))
      const newRanks = new Map(ordered.map((item, index) => [item.id, slots[index]!]))

      // Ranks are unique per project: lift every card out of the way first, then set the final values.
      const offset = cards.length + Math.max(...slots)
      await transaction.execute(sql`update ${card} set "rank" = "rank" + ${offset} where ${eq(card.projectId, projectId)}`)
      const rankCase = sql.join(cards.map(item => sql`when ${card.id} = ${item.id} then ${newRanks.get(item.id)!}`), sql.raw(' '))
      await transaction.execute(sql`update ${card} set "rank" = case ${rankCase} else "rank" end where ${eq(card.projectId, projectId)}`)
      await transaction.update(card).set({ backlogSection: destinationKey!, updatedAt: now }).where(inArray(card.id, [...heldIds]))

      await transaction.insert(domainEvent).values(held.map(item => cardMovedEventSchema.parse({
        id: randomUUID(),
        type: 'card.moved',
        version: 1,
        actorId,
        projectId,
        aggregateType: 'card',
        aggregateId: item.id,
        payload: {
          key: `${prefixRow!.prefix}-${item.number}`,
          previousBacklogSection: key,
          backlogSection: destinationKey,
          previousRank: item.rank,
          rank: newRanks.get(item.id)!
        },
        occurredAt: now
      })))
    }

    const schema = completing ? sprintCompletedEventSchema : sectionDeletedEventSchema
    await transaction.insert(domainEvent).values(schema.parse({
      id: randomUUID(),
      type: schema.shape.type.value,
      version: 1,
      actorId,
      projectId,
      aggregateType: 'section',
      aggregateId: key,
      payload: {
        key,
        name: closing.name,
        ...(destination ? { destinationKey: destination.key, destinationName: destination.name } : {}),
        movedCards: held.length
      },
      occurredAt: now
    }))

    return { items: remaining, movedCards: held.length }
  })
}

/**
 * Switches the project between kanban and sprints and writes `project.mode_changed`, in one transaction under
 * the project lock. The same mode again changes nothing. Sections keep their type, so switching back to sprints
 * finds the planned sprints again. Going back to kanban is refused while a sprint is active; the section that
 * feeds the board is then pinned on top again (the first section stands in when the stored one was deleted
 * meanwhile, since sprint mode does not protect it).
 * Undefined when the project is not the owner's. Returns the sections in order and the stored feed section.
 */
export async function setProjectMode(database: Pick<Database, 'transaction'>, actorId: string, projectId: string, input: ProjectModeInput) {
  const { mode } = projectModeInputSchema.parse(input)

  return database.transaction(async (transaction) => {
    const owned = await lockOwnedProject(transaction, projectId, actorId, 'owner')
    if (!owned) return undefined

    let sections = await transaction.select(sectionColumns).from(section)
      .where(and(eq(section.projectId, projectId), openSection))
      .orderBy(asc(section.position))
    let boardSectionKey = owned.boardSectionKey
    if (mode === owned.mode) return { mode, boardSectionKey, items: sections }

    if (mode === 'kanban') {
      if (sections.some(item => item.sprintState === 'active')) throw new SprintRuleError('Complete the active sprint before you switch to kanban')

      if (!sections.some(item => item.key === boardSectionKey)) {
        boardSectionKey = sections[0]!.key
        await transaction.update(project).set({ boardSectionKey }).where(eq(project.id, projectId))
      }
      if (sections[0]!.key !== boardSectionKey) {
        sections = (await moveLockedSection(transaction, actorId, projectId, boardSectionKey, sections[0]!.key, null))!
      }
    }

    await transaction.update(project).set({ mode }).where(eq(project.id, projectId))
    await transaction.insert(domainEvent).values(projectModeChangedEventSchema.parse({
      id: randomUUID(),
      type: 'project.mode_changed',
      version: 1,
      actorId,
      projectId,
      aggregateType: 'project',
      aggregateId: projectId,
      payload: { previousMode: owned.mode as ProjectMode, mode },
      occurredAt: new Date()
    }))

    return { mode, boardSectionKey, items: sections }
  })
}

/**
 * Makes a section a list or a planned sprint and writes `section.type_changed`, in one transaction under the
 * project lock. The same type again changes nothing. A sprint needs a project in sprint mode and cannot be Inbox;
 * a sprint that has started can no longer become a list. Throws SprintRuleError for those. Undefined when the project is not the owner's
 * or has no such section.
 */
export async function setSectionType(database: Pick<Database, 'transaction'>, actorId: string, projectId: string, key: string, input: SectionTypeInput) {
  const { type } = sectionTypeInputSchema.parse(input)

  return database.transaction(async (transaction) => {
    const owned = await lockOwnedProject(transaction, projectId, actorId)
    if (!owned) return undefined

    const [existing] = await transaction.select(sectionColumns).from(section)
      .where(and(eq(section.projectId, projectId), eq(section.key, key), openSection))
      .limit(1)
    if (!existing) return undefined
    if (existing.type === type) return existing

    if (type === 'sprint') {
      if (owned.mode !== 'sprints') throw new SprintRuleError('Sprints need a project in sprint mode')
      if (key === 'inbox') throw new SprintRuleError('Inbox can\'t be a sprint')
    } else if (existing.sprintState !== 'planned') {
      throw new SprintRuleError('A sprint that has started can\'t become a list')
    }

    const sprintState = type === 'sprint' ? 'planned' as const : null
    await transaction.update(section).set({ type, sprintState }).where(and(eq(section.projectId, projectId), eq(section.key, key)))
    await transaction.insert(domainEvent).values(sectionTypeChangedEventSchema.parse({
      id: randomUUID(),
      type: 'section.type_changed',
      version: 1,
      actorId,
      projectId,
      aggregateType: 'section',
      aggregateId: key,
      payload: { key, name: existing.name, previousType: existing.type, type },
      occurredAt: new Date()
    }))

    return { ...existing, type, sprintState }
  })
}

export async function startSprint(database: Pick<Database, 'transaction'>, actorId: string, projectId: string, key: string, input: StartSprintInput) {
  const { name, endDate, tz } = startSprintInputSchema.parse(input)
  return database.transaction(async (transaction) => {
    const owned = await lockOwnedProject(transaction, projectId, actorId)
    if (!owned) return
    if (owned.mode !== 'sprints' || owned.feedKey) throw new SprintRuleError('Starting a sprint requires sprint mode and no active sprint')

    const occurredAt = new Date()
    const startDate = dayKey(occurredAt.toISOString(), tz)
    if (endDate < startDate) throw new SprintRuleError('The end date cannot be before today')

    const items = (await listSections(transaction, projectId, actorId))!
    const planned = items.find(item => item.key === key)
    if (!planned) return
    if (planned.sprintState !== 'planned') throw new SprintRuleError('Only a planned sprint can start')

    if (name && name !== planned.name) await renameSection(transaction, actorId, projectId, key, { name })
    await transaction.update(section).set({ sprintState: 'active', startDate, endDate })
      .where(and(eq(section.projectId, projectId), eq(section.key, key)))
    const ordered = await moveLockedSection(transaction, actorId, projectId, key, items.find(item => item.key !== key)?.key ?? null, null)
    if (!ordered) throw new SectionNotFoundError()
    await transaction.insert(domainEvent).values(sprintStartedEventSchema.parse({
      id: randomUUID(),
      type: 'section.sprint_started',
      version: 1,
      actorId,
      projectId,
      aggregateType: 'section',
      aggregateId: key,
      payload: { key, name: name ?? planned.name, startDate, endDate },
      occurredAt
    }))
    return { items: ordered }
  })
}
