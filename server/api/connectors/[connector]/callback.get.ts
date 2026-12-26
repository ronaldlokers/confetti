import { createError, defineEventHandler, getRouterParam, sendRedirect } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { runConnectorCallback } from '#server/services/connectors/connectors'
import { returningContext } from '#server/utils/connector-route'
import { readState } from '#server/utils/connector-state'
import { requireUser } from '#server/utils/require-user'

// Where another site sends someone back to after an action sent them there.
export default defineEventHandler(async (event) => {
  const user = await requireUser(event, 'session')
  const connectorId = getRouterParam(event, 'connector')!
  const { state, ...query } = Object.fromEntries(event.url.searchParams)
  const setup = readState(state ?? '')
  // Without a state that can be trusted there is no page to go back to.
  if (!setup || setup.userId !== user.id || setup.connectorId !== connectorId) {
    throw createError({ statusCode: 400, statusMessage: 'This setup has expired. Start it again.' })
  }

  const page = setup.projectId ? `/projects/${setup.projectId}/settings?tab=connector-${connectorId}` : `/admin/connectors/${connectorId}`
  const separator = setup.projectId ? '&' : '?'
  const failed = `${page}${separator}connectorError=1`
  try {
    const context = await returningContext(event, user, setup.projectId)
    if (!context) return sendRedirect(event, failed)
    const { error, redirect } = await runConnectorCallback(useDatabase(), connectorId, context, query)
    return sendRedirect(event, error ? failed : redirect?.url ?? `${page}${separator}connectorReturned=1`)
  } catch (error) {
    console.error(`Setup of connector ${connectorId} was not finished:`, error)
    return sendRedirect(event, failed)
  }
})
