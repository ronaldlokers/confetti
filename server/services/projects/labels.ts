import { randomUUID } from 'node:crypto'

import { and, asc, count, eq, isNull, sql, type SQL } from 'drizzle-orm'

import type { Database } from '#server/database'
import { domainEvent } from '#server/database/schema/domain-event'
import { cardLabel, label } from '#server/database/schema/label'
import { project } from '#server/database/schema/project'
import { assertProjectNotArchived } from '#server/services/projects/archive-project'
import { DEFAULT_LABEL_COLOR } from '#shared/constants/project'
import { labelCreateInputSchema, labelUpdateInputSchema, type LabelCreateInput, type LabelResponse, type LabelUpdateInput } from '#shared/contracts/label'
import { labelArchivedEventSchema, labelCreatedEventSchema, labelRestoredEventSchema, labelUpdatedEventSchema } from '#shared/events/label'

export class LabelNameConflictError extends Error {
  constructor() {
    super('A label with this name already exists')
    this.name = 'LabelNameConflictError'
  }
}

type Reader = Pick<Database, 'select'>

async function ownsProject(database: Reader, projectId: string, ownerId: string) {
  const [owned] = await database.select({ id: project.id }).from(project)
    .where(and(eq(project.id, projectId), eq(project.ownerId, ownerId))).limit(1)
  return Boolean(owned)
}

/** The project's labels with how many cards carry each, in one grouped query, by name ignoring case. */
function selectLabels(database: Reader, projectId: string, where: SQL | undefined) {
  return database
    .select({
      id: label.id,
      name: label.name,
      color: label.color,
      archived: sql<boolean>`${label.archivedAt} is not null`,
      cardCount: count(cardLabel.cardId)
    })
    .from(label)
    .leftJoin(cardLabel, eq(cardLabel.labelId, label.id))
    .where(and(eq(label.projectId, projectId), where))
    .groupBy(label.id)
    .orderBy(asc(sql`lower(${label.name})`), asc(label.id))
}

/** Labels of an owned project, archived ones only on request; undefined when the project is not the owner's. */
export async function listLabels(database: Reader, projectId: string, ownerId: string, includeArchived = false): Promise<LabelResponse[] | undefined> {
  if (!await ownsProject(database, projectId, ownerId)) return undefined
  return selectLabels(database, projectId, includeArchived ? undefined : isNull(label.archivedAt))
}

// pg reports the violated constraint; drizzle wraps the driver error in `cause`.
function isNameConflict(error: unknown) {
  const cause = (error as { cause?: unknown })?.cause ?? error
  const { code, constraint } = (cause ?? {}) as { code?: string, constraint?: string }
  return code === '23505' && constraint === 'label_project_id_name_unique'
}

async function rethrowConflict<T>(write: Promise<T>) {
  try {
    return await write
  } catch (error) {
    if (isNameConflict(error)) throw new LabelNameConflictError()
    throw error
  }
}

/**
 * Adds a label and writes label.created in one transaction. Undefined when the project is not the owner's;
 * throws LabelNameConflictError when the project already has the name, ignoring case.
 */
export async function createLabel(database: Pick<Database, 'transaction'>, actorId: string, projectId: string, input: LabelCreateInput): Promise<LabelResponse | undefined> {
  const { name, color = DEFAULT_LABEL_COLOR } = labelCreateInputSchema.parse(input)

  return database.transaction(async (transaction) => {
    if (!await ownsProject(transaction, projectId, actorId)) return undefined
    await assertProjectNotArchived(transaction, projectId)

    const [created] = await rethrowConflict(transaction.insert(label).values({ projectId, name, color }).returning({ id: label.id }))
    await transaction.insert(domainEvent).values(labelCreatedEventSchema.parse({
      id: randomUUID(),
      type: 'label.created',
      version: 1,
      actorId,
      projectId,
      aggregateType: 'label',
      aggregateId: created!.id,
      payload: { name, color },
      occurredAt: new Date()
    }))

    return { id: created!.id, name, color, archived: false, cardCount: 0 }
  })
}

/**
 * Renames, recolours, archives or restores a label, writing label.updated, label.archived or label.restored in the
 * same transaction. Only what changes is written: archiving an archived label changes nothing and writes no event.
 * Undefined when the project is not the owner's or has no such label; throws LabelNameConflictError on a taken name.
 */
export async function updateLabel(database: Pick<Database, 'transaction'>, actorId: string, projectId: string, labelId: string, input: LabelUpdateInput): Promise<LabelResponse | undefined> {
  const { name, color, archived } = labelUpdateInputSchema.parse(input)

  return database.transaction(async (transaction) => {
    if (!await ownsProject(transaction, projectId, actorId)) return undefined
    await assertProjectNotArchived(transaction, projectId)

    const [existing] = await transaction.select().from(label)
      .where(and(eq(label.projectId, projectId), eq(label.id, labelId)))
      .for('update')
    if (!existing) return undefined

    const changes: { name?: string, color?: typeof existing.color } = {}
    const previous: typeof changes = {}
    if (name !== undefined && name !== existing.name) [changes.name, previous.name] = [name, existing.name]
    if (color !== undefined && color !== existing.color) [changes.color, previous.color] = [color, existing.color]
    const toggle = archived === undefined || archived === (existing.archivedAt !== null) ? undefined : archived

    if (Object.keys(changes).length > 0 || toggle !== undefined) {
      await rethrowConflict(transaction.update(label)
        .set({ ...changes, ...(toggle === undefined ? {} : { archivedAt: toggle ? new Date() : null }) })
        .where(eq(label.id, labelId)))
    }

    const event = { id: randomUUID(), version: 1, actorId, projectId, aggregateType: 'label', aggregateId: labelId, occurredAt: new Date() }
    const currentName = changes.name ?? existing.name
    if (Object.keys(changes).length > 0) {
      await transaction.insert(domainEvent).values(labelUpdatedEventSchema.parse({ ...event, type: 'label.updated', payload: { name: currentName, changes, previous } }))
    }
    if (toggle !== undefined) {
      const schema = toggle ? labelArchivedEventSchema : labelRestoredEventSchema
      await transaction.insert(domainEvent).values(schema.parse({ ...event, id: randomUUID(), type: toggle ? 'label.archived' : 'label.restored', payload: { name: currentName } }))
    }

    const [updated] = await selectLabels(transaction, projectId, eq(label.id, labelId))
    return updated
  })
}
