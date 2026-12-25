import { randomUUID } from 'node:crypto'

import type { Database } from '#server/database'
import { domainEvent } from '#server/database/schema/domain-event'
import { project } from '#server/database/schema/project'
import { projectMember } from '#server/database/schema/project-member'
import type { CreateProjectInput } from '#shared/contracts/project'
import { createProjectSchema } from '#shared/contracts/project'
import { projectCreatedEventSchema } from '#shared/events/project'
import { grantNewProject, holdCreatePermission, type Credential } from '#server/services/tokens/create-permission'
import { createDefaultSections } from './sections'

type TransactionalDatabase = Pick<Database, 'transaction'>

export class ProjectPrefixConflictError extends Error {
  constructor() {
    super('Project prefix is already in use')
    this.name = 'ProjectPrefixConflictError'
  }
}

export class CreateProjectForbiddenError extends Error {
  constructor() {
    super('Forbidden')
    this.name = 'CreateProjectForbiddenError'
  }
}

/** With a `credential`, the API token or connected app that asks gets read and write access to the new project. */
export async function createProject(
  database: TransactionalDatabase,
  actorId: string,
  input: CreateProjectInput,
  credential?: Credential
) {
  const values = createProjectSchema.parse(input)

  return database.transaction(async (transaction) => {
    if (credential && !await holdCreatePermission(transaction, credential)) throw new CreateProjectForbiddenError()

    const [created] = await transaction
      .insert(project)
      .values({ ownerId: actorId, ...values })
      .onConflictDoNothing({ target: project.prefix })
      .returning()

    if (!created) {
      throw new ProjectPrefixConflictError()
    }

    await transaction.insert(projectMember).values({ projectId: created.id, userId: actorId, role: 'owner' })
    if (credential) await grantNewProject(transaction, credential, created.id)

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
