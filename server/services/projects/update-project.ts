import { randomUUID } from 'node:crypto'

import { and, eq } from 'drizzle-orm'

import type { Database } from '#server/database'
import { domainEvent } from '#server/database/schema/domain-event'
import { project } from '#server/database/schema/project'
import { ArchivedProjectError } from '#server/services/projects/archive-project'
import { updateProjectSchema, type UpdateProjectInput } from '#shared/contracts/project'
import { projectRenamedEventSchema } from '#shared/events/project'

/**
 * Renames an owned project and writes `project.renamed` in the same transaction. Only the name is touched: the
 * prefix is part of every card key. The same name again changes nothing. Undefined when the project is not the owner's.
 */
export async function renameProject(database: Pick<Database, 'transaction'>, actorId: string, projectId: string, input: UpdateProjectInput) {
  const { name } = updateProjectSchema.parse(input)

  return database.transaction(async (transaction) => {
    // Row lock: two renames in a row keep their previousName chain intact.
    const [current] = await transaction.select({ name: project.name, archivedAt: project.archivedAt }).from(project)
      .where(and(eq(project.id, projectId), eq(project.ownerId, actorId)))
      .for('update')
    if (!current) return false
    if (current.archivedAt) throw new ArchivedProjectError()
    if (current.name === name) return true

    await transaction.update(project).set({ name }).where(and(eq(project.id, projectId), eq(project.ownerId, actorId)))
    await transaction.insert(domainEvent).values(projectRenamedEventSchema.parse({
      id: randomUUID(),
      type: 'project.renamed',
      version: 1,
      actorId,
      projectId,
      aggregateType: 'project',
      aggregateId: projectId,
      payload: { name, previousName: current.name },
      occurredAt: new Date()
    }))
    return true
  })
}
