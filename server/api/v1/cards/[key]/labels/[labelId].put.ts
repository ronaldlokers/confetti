import { defineEventHandler, getRouterParam } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { ArchivedCardError } from '#server/services/cards/archive-card'
import { ArchivedLabelError, LabelNotFoundError, setCardLabel } from '#server/services/cards/card-labels'
import { CardNotFoundError } from '#server/services/cards/update-card'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'
import { serializeCardDetail } from '#server/utils/serialize-card-detail'
import { labelResponseSchema } from '#shared/contracts/label'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const labelId = labelResponseSchema.shape.id.safeParse(getRouterParam(event, 'labelId'))
  if (!labelId.success) throw apiError(404, 'Label not found')

  try {
    return serializeCardDetail(await setCardLabel(useDatabase(), user.id, getRouterParam(event, 'key') ?? '', labelId.data, true), user.readablePrefixes)
  } catch (error) {
    if (error instanceof CardNotFoundError || error instanceof LabelNotFoundError) throw apiError(404, error.message)
    if (error instanceof ArchivedLabelError) throw apiError(422, error.message)
    if (error instanceof ArchivedCardError) throw apiError(409, error.message)
    throw error
  }
})
