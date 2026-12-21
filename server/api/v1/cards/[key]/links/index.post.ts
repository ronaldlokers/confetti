import { readValidatedBody, setResponseStatus } from 'nuxt/server'
import { useDatabase } from '#server/database'
import { changeLink } from '#server/services/cards/card-links'
import { linkHandler } from '#server/utils/link-handler'
import { createLinkSchema } from '#shared/contracts/card'

export default linkHandler(async (event, userId, key, scope) => {
  const input = await readValidatedBody(event, createLinkSchema)
  const result = await changeLink(useDatabase(), userId, key, input, scope)
  setResponseStatus(event, 201)
  return result
})
