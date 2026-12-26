import { defineEventHandler } from 'nuxt/server'

import { answerConnectorAction, requireProjectConnector } from '#server/utils/connector-route'

export default defineEventHandler(async (event) => {
  const { user, context } = await requireProjectConnector(event, true)
  return answerConnectorAction(event, user, context)
})
