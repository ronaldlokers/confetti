import { createError, defineEventHandler, getRouterParam, type RequestEvent } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { findConnector, runConnectorWebhook } from '#server/services/connectors/connectors'
import { connectorAnswer } from '#server/utils/connector-route'

const MAX_BYTES = 5 * 1024 * 1024

/** The exact text that was sent, because a signature is over that. Stops reading at the limit: anyone can call this. */
async function readText(event: RequestEvent) {
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of event.req.body ?? []) {
    size += chunk.byteLength
    if (size > MAX_BYTES) throw createError({ statusCode: 413, statusMessage: 'Payload too large' })
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}

// Public: the connector checks who sent it.
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'connector')!
  const { status } = await connectorAnswer((async () => {
    findConnector(id)
    return runConnectorWebhook(useDatabase(), id, Object.fromEntries(event.req.headers), await readText(event))
  })())
  event.res.status = status
  return ''
})
