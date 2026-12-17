import { defineEventHandler, getRouterParam } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { getProject } from '#server/services/projects/get-project'
import { setProjectArchived, SprintRunningError } from '#server/services/projects/archive-project'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'
import { projectDetailResponseSchema, projectResponseSchema } from '#shared/contracts/project'

/** POST archive (on) or restore a project; answers the project. Repeating it changes nothing. */
export function projectArchiveHandler(on: boolean) {
  return defineEventHandler(async (event) => {
    const user = await requireUser(event)
    const projectId = projectResponseSchema.shape.id.safeParse(getRouterParam(event, 'id'))
    if (!projectId.success) throw apiError(404, 'Project not found')

    const database = useDatabase()
    try {
      if (!await setProjectArchived(database, user.id, projectId.data, on)) throw apiError(404, 'Project not found')
    } catch (error) {
      if (error instanceof SprintRunningError) throw apiError(409, error.message)
      throw error
    }

    const project = await getProject(database, projectId.data, user.id)
    return projectDetailResponseSchema.parse({
      ...project,
      archivedAt: project!.archivedAt?.toISOString() ?? null,
      createdAt: project!.createdAt.toISOString(),
      updatedAt: project!.updatedAt.toISOString()
    })
  })
}
