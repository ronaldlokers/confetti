import { defineEventHandler, getRouterParam, readValidatedBody } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { getProject } from '#server/services/projects/get-project'
import { renameProject } from '#server/services/projects/update-project'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'
import { projectDetailResponseSchema, projectResponseSchema, updateProjectSchema } from '#shared/contracts/project'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const projectId = projectResponseSchema.shape.id.safeParse(getRouterParam(event, 'id'))

  if (!projectId.success) {
    throw apiError(404, 'Project not found')
  }

  const input = await readValidatedBody(event, updateProjectSchema)
  const database = useDatabase()

  if (!await renameProject(database, user.id, projectId.data, input)) {
    throw apiError(404, 'Project not found')
  }

  const project = await getProject(database, projectId.data, user.id)

  return projectDetailResponseSchema.parse({
    ...project,
    archivedAt: project!.archivedAt?.toISOString() ?? null,
    createdAt: project!.createdAt.toISOString(),
    updatedAt: project!.updatedAt.toISOString()
  })
})
