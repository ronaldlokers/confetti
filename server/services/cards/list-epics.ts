import { and, asc, eq } from 'drizzle-orm'

import type { Database } from '#server/database'
import { card } from '#server/database/schema/card'
import { project } from '#server/database/schema/project'

export async function listEpics(database: Pick<Database, 'select'>, projectId: string, ownerId: string) {
  const [ownedProject] = await database
    .select({ prefix: project.prefix })
    .from(project)
    .where(and(eq(project.id, projectId), eq(project.ownerId, ownerId)))
    .limit(1)

  if (!ownedProject) return

  const epics = await database.select().from(card)
    .where(and(eq(card.projectId, projectId), eq(card.type, 'epic')))
    .orderBy(asc(card.rank))

  return epics.map(epic => ({ ...epic, key: `${ownedProject.prefix}-${epic.number}` }))
}
