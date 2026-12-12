import { and, asc, eq } from 'drizzle-orm'

import type { Database } from '#server/database'
import { project } from '#server/database/schema/project'
import { section } from '#server/database/schema/section'
import { DEFAULT_BACKLOG_SECTIONS } from '#shared/constants/card'

/** Gives a new project Ready, Refined and Inbox; call it in the transaction that inserts the project. */
export async function createDefaultSections(database: Pick<Database, 'insert'>, projectId: string) {
  await database.insert(section).values(
    DEFAULT_BACKLOG_SECTIONS.map(({ key, name }, position) => ({ projectId, key, name, position }))
  )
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
