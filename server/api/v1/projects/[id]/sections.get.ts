import { createError, defineEventHandler, getRouterParam } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { boardSettingsOf, listDeletedSections, listSections } from '#server/services/projects/sections'
import { requireUser } from '#server/utils/require-user'
import { projectResponseSchema } from '#shared/contracts/project'
import { sectionListResponseSchema } from '#shared/contracts/section'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const projectId = projectResponseSchema.shape.id.safeParse(getRouterParam(event, 'id'))

  if (!projectId.success) {
    throw createError({ statusCode: 404, statusMessage: 'Project not found' })
  }

  const items = await listSections(useDatabase(), projectId.data, user.id)

  if (!items) {
    throw createError({ statusCode: 404, statusMessage: 'Project not found' })
  }

  const settings = await boardSettingsOf(useDatabase(), projectId.data)

  return sectionListResponseSchema.parse({
    items,
    deleted: await listDeletedSections(useDatabase(), projectId.data),
    boardSectionKey: settings?.key,
    mode: settings?.mode
  })
})
