import { defineEventHandler, getQuery } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { listProjects } from '#server/services/projects/list-projects'
import { requireUser } from '#server/utils/require-user'
import { projectListQuerySchema, projectListResponseSchema } from '#shared/contracts/project'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event, 'project-list')
  const projects = await listProjects(useDatabase(), user.id, user.readableProjectIds, projectListQuerySchema.parse(getQuery(event)).archived === 'true')

  return projectListResponseSchema.parse(projects.map(project => ({
    id: project.id,
    name: project.name,
    prefix: project.prefix,
    boardSectionKey: project.boardSectionKey,
    mode: project.mode,
    archivedAt: project.archivedAt?.toISOString() ?? null,
    role: project.role,
    owner: { name: project.ownerName },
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
