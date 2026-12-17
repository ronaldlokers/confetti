import { randomUUID } from 'node:crypto'

import { and, eq, isNull, sql } from 'drizzle-orm'

import type { Database } from '#server/database'
import { domainEvent } from '#server/database/schema/domain-event'
import { project } from '#server/database/schema/project'
import { section } from '#server/database/schema/section'
import { projectArchivedEventSchema, projectRestoredEventSchema } from '#shared/events/project'

export class ArchivedProjectError extends Error {
  constructor() {
    super('Project is archived')
    this.name = 'ArchivedProjectError'
  }
}

export class SprintRunningError extends Error {
  constructor(sprintName: string) {
    super(`Complete ${sprintName} before you archive this project.`)
    this.name = 'SprintRunningError'
  }
}

/** Archived projects are read-only: every change but restore calls this first, inside its transaction. */
export async function assertProjectNotArchived(database: Pick<Database, 'select' | 'execute'>, projectId: string) {
  // The per-project advisory lock the card writes use (re-entrant), so an archive in flight finishes first. A shared row
  // lock would deadlock with the project row update that numbers a new card.
  await database.execute(sql`select pg_advisory_xact_lock(hashtext(${projectId}))`)
  const [found] = await database.select({ archivedAt: project.archivedAt }).from(project).where(eq(project.id, projectId)).limit(1)
  if (found?.archivedAt) throw new ArchivedProjectError()
}

/**
 * Archives (on) or restores an owned project, with a project.archived or project.restored event. A project with a
 * running sprint cannot be archived. A project already in that state is left alone. False when it is not the owner's.
 */
export async function setProjectArchived(database: Pick<Database, 'transaction'>, actorId: string, projectId: string, on: boolean) {
  return database.transaction(async (transaction) => {
    await transaction.execute(sql`select pg_advisory_xact_lock(hashtext(${projectId}))`)
    const [current] = await transaction.select({ archivedAt: project.archivedAt }).from(project)
      .where(and(eq(project.id, projectId), eq(project.ownerId, actorId)))
      .for('update')
    if (!current) return false
    if ((current.archivedAt !== null) === on) return true

    if (on) {
      const [running] = await transaction.select({ name: section.name }).from(section)
        .where(and(eq(section.projectId, projectId), eq(section.sprintState, 'active'), isNull(section.deletedAt)))
        .limit(1)
      if (running) throw new SprintRunningError(running.name)
    }

    const now = new Date()
    await transaction.update(project).set({ archivedAt: on ? now : null }).where(eq(project.id, projectId))
    await transaction.insert(domainEvent).values((on ? projectArchivedEventSchema : projectRestoredEventSchema).parse({
      id: randomUUID(),
      type: on ? 'project.archived' : 'project.restored',
      version: 1,
      actorId,
      projectId,
      aggregateType: 'project',
      aggregateId: projectId,
      payload: {},
      occurredAt: now
    }))
    return true
  })
}
