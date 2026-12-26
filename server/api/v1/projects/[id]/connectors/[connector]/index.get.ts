import { defineEventHandler } from 'nuxt/server'

import { answerConnectorPage, requireProjectConnector } from '#server/utils/connector-route'

export default defineEventHandler(async (event) => {
  const { context } = await requireProjectConnector(event, false)
  return answerConnectorPage(event, context)
})
