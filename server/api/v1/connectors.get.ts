import { defineEventHandler } from 'nuxt/server'

import { connectors } from '#connectors'
import { requireUser } from '#server/utils/require-user'
import type { ConnectorSummary } from '#shared/contracts/connectors'

export default defineEventHandler(async (event): Promise<ConnectorSummary[]> => {
  await requireUser(event, 'session')
  return connectors.map(({ id, name, icon, scopes }) => ({ id, name, icon, scopes }))
})
