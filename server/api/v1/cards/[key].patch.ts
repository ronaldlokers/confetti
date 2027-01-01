import {
  defineEventHandler,
  getRouterParam,
  readValidatedBody
} from 'nuxt/server'

import { useDatabase } from '#server/database'
import { LinkError } from '#server/services/cards/card-links'
import { ArchivedCardError } from '#server/services/cards/archive-card'
import { CardParentError, CardTypeNotFoundError } from '#server/services/cards/card-type'
import { CardTypeChangeError } from '#server/services/cards/change-card-type'
import { CardEpicValidationError } from '#server/services/cards/update-card-epic'
import { listCardAssignees, NotAssignableError } from '#server/services/cards/card-assignees'
import { CustomFieldValueError } from '#server/services/cards/card-custom-fields'
import { CardNotFoundError, EpicStatusUpdateError, InvalidCustomFieldsError, InvalidEstimateError, InvalidIssueKindError, InvalidPriorityError, updateCard } from '#server/services/cards/update-card'
import { apiError } from '#server/utils/api-error'
import { StatusNotFoundError } from '#server/services/cards/card-status'
import { requireUser } from '#server/utils/require-user'
import { cardKeySchema, cardResponseSchema, updateCardSchema } from '#shared/contracts/card'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const key = cardKeySchema.safeParse(getRouterParam(event, 'key'))

  if (!key.success) {
    throw apiError(404, 'Card not found')
  }

  const input = await readValidatedBody(event, updateCardSchema)
  let updated

  try {
    updated = await updateCard(useDatabase(), user.id, key.data, input)
  } catch (error) {
    if (error instanceof CardNotFoundError) {
      throw apiError(404, error.message)
    }

    if (error instanceof EpicStatusUpdateError || error instanceof StatusNotFoundError || error instanceof InvalidEstimateError || error instanceof InvalidIssueKindError || error instanceof InvalidPriorityError || error instanceof InvalidCustomFieldsError || error instanceof CustomFieldValueError || error instanceof NotAssignableError || error instanceof CardTypeNotFoundError || error instanceof CardParentError || error instanceof CardTypeChangeError || error instanceof CardEpicValidationError) {
      throw apiError(422, error.message)
    }

    if (error instanceof LinkError) throw apiError(error.status, error.message)
    if (error instanceof ArchivedCardError) throw apiError(409, error.message)
    throw error
  }

  const assignees = await listCardAssignees(useDatabase(), [updated.id])

  return cardResponseSchema.parse({
    ...updated,
    assignees: assignees.get(updated.id) ?? [],
    createdAt: updated.createdAt.toISOString(),
    updatedAt: updated.updatedAt.toISOString()
  })
})
