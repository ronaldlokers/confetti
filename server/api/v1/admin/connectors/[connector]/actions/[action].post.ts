import { defineEventHandler } from 'nuxt/server'

import { answerConnectorAction, requireAdminConnector } from '#server/utils/connector-route'

export default defineEventHandler(async (event) => {
  const { user, context } = await requireAdminConnector(event)
  return answerConnectorAction(event, user, context)
})
