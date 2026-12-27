import type { z } from 'zod'

import { connectors, type Connector } from '#connectors'
import type { Database } from '#server/database'
import { rememberDelivery, savePullRequest } from '#server/services/connectors/pull-requests'
import { queueRefresh } from '#server/services/connectors/refresh'
import { queueSync } from '#server/services/connectors/sync'
import { changeRepositories, connectorRepositories, disconnectEverywhere, isConnected } from '#server/services/connectors/repositories'
import { readSecrets, saveSecrets } from '#server/services/connectors/secrets'
import { connectorPageSchema, connectorResultSchema, connectorWebhookResultSchema, type ConnectorActionInput, type ConnectorRequest } from '#shared/contracts/connectors'

type ConnectorDatabase = Pick<Database, 'select' | 'update' | 'transaction'>
/** Who asks for what. The service adds what Confetti keeps for the connector. */
export type ConnectorContext = Omit<ConnectorRequest, 'secrets' | 'repositories'>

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
export async function ask<T>(connector: Connector, schema: z.ZodType<T>, call: () => Promise<unknown>) {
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

async function requestFor(database: ConnectorDatabase, id: string, context: ConnectorContext): Promise<ConnectorRequest> {
  return {
    ...context,
    secrets: await readSecrets(database, id),
    repositories: context.project ? await connectorRepositories(database, id, context.project.id) : []
  }
}

/** Asks for a result, saves what it says to save and returns the rest. */
async function run(database: ConnectorDatabase, id: string, context: ConnectorContext, call: (connector: Connector, request: ConnectorRequest) => Promise<unknown>) {
  const connector = findConnector(id, context.scope)
  const request = await requestFor(database, id, context)
  const { secrets, repositories, ...answer } = await ask(connector, connectorResultSchema, () => call(connector, request))
  if (secrets || repositories) {
    await database.transaction(async (transaction) => {
      if (secrets) await saveSecrets(transaction, id, secrets)
      if (repositories) await changeRepositories(transaction, id, context.project?.id ?? null, context.user.id, repositories)
    })
  }
  // Not awaited: reading the history of a repository takes a while.
  if (repositories?.connect?.length) void queueSync(database, { onlyNew: true })
  return answer
}

export async function connectorPage(database: ConnectorDatabase, id: string, context: ConnectorContext) {
  const connector = findConnector(id, context.scope)
  const request = await requestFor(database, id, context)
  return ask(connector, connectorPageSchema(connector.icon), () => connector.page(request))
}

export const runConnectorAction = (database: ConnectorDatabase, id: string, context: ConnectorContext, input: ConnectorActionInput & { action: string, state: string }) =>
  run(database, id, context, (connector, request) => connector.action({ ...request, ...input }))

export const runConnectorCallback = (database: ConnectorDatabase, id: string, context: ConnectorContext, query: Record<string, string>) =>
  run(database, id, context, (connector, request) => connector.callback({ ...request, query }))

export async function runConnectorWebhook(database: ConnectorDatabase, id: string, headers: Record<string, string>, body: string) {
  const connector = findConnector(id)
  const secrets = await readSecrets(database, id)
  const { secrets: changes, status, delivery, disconnect, pullRequest, refresh } = await ask(connector, connectorWebhookResultSchema, () => connector.webhook({ headers, body, secrets }))
  // On its own: every message saves the same secrets, so inside the transaction below they would wait for each other.
  if (changes) await saveSecrets(database, id, changes)
  if (disconnect?.length || pullRequest) {
    // When this fails the delivery is forgotten too, so sending it again works.
    await database.transaction(async (transaction) => {
      if (delivery && !await rememberDelivery(transaction, id, delivery)) return
      if (disconnect?.length) await disconnectEverywhere(transaction, id, disconnect)
      if (pullRequest) await savePullRequest(transaction, connector, pullRequest)
    })
  }
  // Not awaited: the service waits for the answer.
  if (refresh && await isConnected(database, id, refresh.repositoryId)) queueRefresh(database, connector, refresh.targets)
  return { status }
}
