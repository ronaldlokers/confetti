import { defineEventHandler } from 'nuxt/server'

import { projectListResponseSchema } from '../../../../shared/contracts/project'
import { useDatabase } from '../../../database'
import { listProjects } from '../../../services/projects/list-projects'
import { requireUser } from '../../../utils/require-user'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const projects = await listProjects(useDatabase(), user.id)

  return projectListResponseSchema.parse(projects.map(project => ({
    id: project.id,
    name: project.name,
    prefix: project.prefix,
    createdAt: project.createdAt.toISOString(),
    updatedAt: project.updatedAt.toISOString()
  })))
})
