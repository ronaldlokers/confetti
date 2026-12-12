import { randomUUID } from 'node:crypto'

import type { Database } from '#server/database'
import { domainEvent } from '#server/database/schema/domain-event'
import { project } from '#server/database/schema/project'
import type { CreateProjectInput } from '#shared/contracts/project'
import { createProjectSchema } from '#shared/contracts/project'
import { projectCreatedEventSchema } from '#shared/events/project'
import { createDefaultSections } from './sections'

type TransactionalDatabase = Pick<Database, 'transaction'>

export class ProjectPrefixConflictError extends Error {
  constructor() {
    super('Project prefix is already in use')
    this.name = 'ProjectPrefixConflictError'
  }
}

export async function createProject(
  database: TransactionalDatabase,
  actorId: string,
  input: CreateProjectInput
) {
  const values = createProjectSchema.parse(input)

  return database.transaction(async (transaction) => {
    const [created] = await transaction
      .insert(project)
      .values({ ownerId: actorId, ...values })
      .onConflictDoNothing({ target: [project.ownerId, project.prefix] })
      .returning()

    if (!created) {
      throw new ProjectPrefixConflictError()
    }

    await createDefaultSections(transaction, created.id)

    const event = projectCreatedEventSchema.parse({
      id: randomUUID(),
      type: 'project.created',
      version: 1,
      actorId,
      projectId: created.id,
      aggregateType: 'project',
      aggregateId: created.id,
      payload: values,
      occurredAt: new Date()
    })

    await transaction.insert(domainEvent).values(event)

    return created
  })
}
