import {
  defineEventHandler,
  getRouterParam,
  readValidatedBody,
  setResponseStatus
} from 'nuxt/server'
import { z } from 'zod'

import { useDatabase } from '#server/database'
import {
  CardProjectNotFoundError,
  createCard
} from '#server/services/cards/create-card'
import { listCardAssignees, NotAssignableError } from '#server/services/cards/card-assignees'
import { ArchivedLabelError, LabelNotFoundError } from '#server/services/cards/card-labels'
import { StatusNotFoundError } from '#server/services/cards/card-status'
import { CardEpicValidationError } from '#server/services/cards/update-card-epic'
import { SectionNotFoundError } from '#server/services/projects/sections'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'
import { createCardSchema, createdCardResponseSchema } from '#shared/contracts/card'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const projectId = z.uuid().safeParse(getRouterParam(event, 'id'))

  if (!projectId.success) {
    throw apiError(404, 'Project not found')
  }

  const input = await readValidatedBody(event, createCardSchema)
  let created

  try {
    created = await createCard(useDatabase(), user.id, projectId.data, input)
  } catch (error) {
    if (error instanceof CardProjectNotFoundError) {
      throw apiError(404, error.message)
    }

    if (error instanceof SectionNotFoundError) {
      throw apiError(422, error.message)
    }

    if (error instanceof CardEpicValidationError || error instanceof NotAssignableError || error instanceof StatusNotFoundError || error instanceof LabelNotFoundError || error instanceof ArchivedLabelError) {
      throw apiError(422, error.message)
    }

    throw error
  }

  setResponseStatus(event, 201)
  const assignees = await listCardAssignees(useDatabase(), [created.id])

  return createdCardResponseSchema.parse({
    id: created.id,
    key: created.key,
    estimate: created.estimate,
    dueDate: created.dueDate,
    priority: created.priority,
    issueKind: created.issueKind,
    title: created.title,
    description: created.description,
    backlogSection: created.backlogSection,
    status: created.status,
    statusId: created.statusId,
    statusName: created.statusName,
    rank: created.rank,
    assignees: assignees.get(created.id) ?? [],
    labels: created.labels,
    createdAt: created.createdAt.toISOString(),
    updatedAt: created.updatedAt.toISOString()
  })
})
