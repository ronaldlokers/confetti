import {
  defineEventHandler,
  getRouterParam
} from 'nuxt/server'

import { useDatabase } from '#server/database'
import { getProject } from '#server/services/projects/get-project'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'
import { projectDetailResponseSchema, projectResponseSchema } from '#shared/contracts/project'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const projectId = projectResponseSchema.shape.id.safeParse(getRouterParam(event, 'id'))

  if (!projectId.success) {
    throw apiError(404, 'Project not found')
  }

  const project = await getProject(useDatabase(), projectId.data, user.id)

  if (!project) {
    throw apiError(404, 'Project not found')
  }

  return projectDetailResponseSchema.parse({
    id: project.id,
    name: project.name,
    prefix: project.prefix,
    boardSectionKey: project.boardSectionKey,
    mode: project.mode,
    archivedAt: project.archivedAt?.toISOString() ?? null,
    role: project.role,
    createdAt: project.createdAt.toISOString(),
    updatedAt: project.updatedAt.toISOString(),
    openIssues: project.openIssues,
    inProgressIssues: project.inProgressIssues,
    doneIssues: project.doneIssues,
    cardTypes: project.cardTypes
  })
})
