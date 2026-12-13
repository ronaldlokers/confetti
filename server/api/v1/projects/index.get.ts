import { defineEventHandler } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { listProjects } from '#server/services/projects/list-projects'
import { requireUser } from '#server/utils/require-user'
import { projectListResponseSchema } from '#shared/contracts/project'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event, 'project-list')
  const projects = await listProjects(useDatabase(), user.id, user.readableProjectIds)

  return projectListResponseSchema.parse(projects.map(project => ({
    id: project.id,
    name: project.name,
    prefix: project.prefix,
    boardSectionKey: project.boardSectionKey,
    mode: project.mode,
    createdAt: project.createdAt.toISOString(),
    updatedAt: project.updatedAt.toISOString(),
    openIssues: project.openIssues,
    inProgressIssues: project.inProgressIssues,
    doneIssues: project.doneIssues,
    epics: project.epics,
    lastActivityAt: project.lastActivityAt.toISOString(),
    inProgressCard: project.inProgressCard
  })))
})
