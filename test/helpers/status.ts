import { and, asc, eq } from 'drizzle-orm'

import type { Database } from '~~/server/database'
import { projectStatus } from '~~/server/database/schema/project-status'
import type { CardStatus } from '~~/shared/constants/card'

/** The id of a project's first status in `category`, for seeding `card.statusId` (a new project has To Do, In Progress and Done). */
export async function statusIdOf(database: Pick<Database, 'select'>, projectId: string, category: CardStatus) {
  const [found] = await database.select({ id: projectStatus.id }).from(projectStatus)
    .where(and(eq(projectStatus.projectId, projectId), eq(projectStatus.category, category)))
    .orderBy(asc(projectStatus.position)).limit(1)
  if (!found) throw new Error(`Project has no ${category} status`)
  return found.id
}
