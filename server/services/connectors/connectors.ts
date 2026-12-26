import type { z } from 'zod'

import { connectors, type Connector } from '#connectors'
import type { Database } from '#server/database'
import { readSecrets, saveSecrets } from '#server/services/connectors/secrets'
import { connectorPageSchema, connectorResultSchema, connectorWebhookResultSchema, type ConnectorActionInput, type ConnectorRequest } from '#shared/contracts/connectors'

type ConnectorDatabase = Pick<Database, 'select' | 'transaction'>
/** Who asks for what. The service adds the secrets. */
export type ConnectorContext = Omit<ConnectorRequest, 'secrets'>

const ANSWER_WITHIN = 10_000

export class ConnectorError extends Error {
  constructor(readonly reason: 'not_found' | 'failed') {
    super(reason === 'failed' ? 'The connector failed' : 'Connector not found')
  }
}

export function findConnector(id: string, scope?: ConnectorRequest['scope']) {
  const connector = connectors.find(connector => connector.id === id)
  if (!connector || (scope && !connector.scopes.includes(scope))) throw new ConnectorError('not_found')
  return connector
}

/** Calls the connector and checks its answer. Whatever goes wrong inside it becomes one ConnectorError. */
async function ask<T>(connector: Connector, schema: z.ZodType<T>, call: () => Promise<unknown>) {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return schema.parse(await Promise.race([
      call(),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`No answer within ${ANSWER_WITHIN} ms`)), ANSWER_WITHIN)
      })
    ]))
  } catch (error) {
    console.error(`Connector ${connector.id} failed:`, error)
    throw new ConnectorError('failed')
  } finally {
    clearTimeout(timer)
  }
}

export async function connectorPage(database: ConnectorDatabase, id: string, context: ConnectorContext) {
  const connector = findConnector(id, context.scope)
  const secrets = await readSecrets(database, id)
  return ask(connector, connectorPageSchema(connector.icon), () => connector.page({ ...context, secrets }))
}

export async function runConnectorAction(database: ConnectorDatabase, id: string, context: ConnectorContext, input: ConnectorActionInput & { action: string, state: string }) {
  const connector = findConnector(id, context.scope)
  const secrets = await readSecrets(database, id)
  const { secrets: changes, ...answer } = await ask(connector, connectorResultSchema, () => connector.action({ ...context, ...input, secrets }))
  if (changes) await saveSecrets(database, id, changes)
  return answer
}

export async function runConnectorCallback(database: ConnectorDatabase, id: string, context: ConnectorContext, query: Record<string, string>) {
  const connector = findConnector(id, context.scope)
  const secrets = await readSecrets(database, id)
  const { secrets: changes, ...answer } = await ask(connector, connectorResultSchema, () => connector.callback({ ...context, query, secrets }))
  if (changes) await saveSecrets(database, id, changes)
  return answer
}

export async function runConnectorWebhook(database: ConnectorDatabase, id: string, headers: Record<string, string>, body: string) {
  const connector = findConnector(id)
  const secrets = await readSecrets(database, id)
  const { secrets: changes, status } = await ask(connector, connectorWebhookResultSchema, () => connector.webhook({ headers, body, secrets }))
  if (changes) await saveSecrets(database, id, changes)
  return { status }
}
