import { getRouterParam } from 'nuxt/server'
import { z } from 'zod'
import { useDatabase } from '#server/database'
import { changeLink } from '#server/services/cards/card-links'
import { linkHandler } from '#server/utils/link-handler'
import { apiError } from '#server/utils/api-error'

export default linkHandler((event, userId, key, scope) => {
  const id = z.uuid().safeParse(getRouterParam(event, 'linkId'))
  if (!id.success) throw apiError(404, 'Link not found')
  return changeLink(useDatabase(), userId, key, { remove: id.data }, scope)
})
