import { defineEventHandler } from 'nuxt/server'

import { answerConnectorPage, requireAdminConnector } from '#server/utils/connector-route'

export default defineEventHandler(async (event) => {
  const { context } = await requireAdminConnector(event)
  return answerConnectorPage(event, context)
})
