import {
  createError,
  defineEventHandler,
  getRouterParam
} from 'nuxt/server'

import { useDatabase } from '#server/database'
import { getProject } from '#server/services/projects/get-project'
import { requireUser } from '#server/utils/require-user'
import { projectResponseSchema } from '#shared/contracts/project'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const projectId = projectResponseSchema.shape.id.safeParse(getRouterParam(event, 'id'))

  if (!projectId.success) {
    throw createError({ statusCode: 404, statusMessage: 'Project not found' })
  }

  const project = await getProject(useDatabase(), projectId.data, user.id)

  if (!project) {
    throw createError({ statusCode: 404, statusMessage: 'Project not found' })
  }

  return projectResponseSchema.parse({
    id: project.id,
    name: project.name,
    prefix: project.prefix,
    createdAt: project.createdAt.toISOString(),
    updatedAt: project.updatedAt.toISOString()
  })
})
