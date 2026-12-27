import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { connectors, type Connector } from '#connectors'
import { connectorPage, runConnectorAction, runConnectorCallback, runConnectorWebhook, type ConnectorContext } from '#server/services/connectors/connectors'
import { readSecrets, saveSecrets } from '#server/services/connectors/secrets'
import { inRollbackTransaction } from '~~/test/helpers/database'

const context: ConnectorContext = { scope: 'admin', locale: 'en', publicUrl: 'https://confetti.test', canEdit: true, project: null, user: { id: 'ada', name: 'Ada' } }
const input = { action: 'save', params: {}, values: {}, state: 'state' }

/** Registers a connector for one test. */
function register(overrides: Partial<Connector>) {
  const nothing = async () => ({})
  connectors.push({ id: 'acme', name: 'Acme', icon: 'i-tabler-puzzle', scopes: ['admin'], pullRequestExample: 'https://acme.test/1', page: nothing, action: nothing, callback: nothing, webhook: nothing, pullRequest: nothing, refresh: nothing, sync: nothing, ...overrides })
}

beforeEach(() => {
  connectors.length = 0
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  connectors.length = 0
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('connector service', () => {
  test('gives the page, made with the saved secrets', () => inRollbackTransaction(async (transaction) => {
    register({ page: async ({ secrets, user }) => ({ children: [{ type: 'text', text: `${user.name} ${secrets.id}` }, { type: 'icon', name: 'i-tabler-puzzle' }] }) })
    await saveSecrets(transaction, 'acme', { id: '42' })
    expect((await connectorPage(transaction, 'acme', context)).children[0]).toEqual({ type: 'text', text: 'Ada 42' })
  }))

  test.each<[string, Connector['page']]>([
    ['returns an invalid tree', async () => ({ children: [{ type: 'html' }] })],
    ['throws', async () => { throw new Error('Down') }],
    ['throws before returning a promise', () => { throw new Error('Down') }]
  ])('fails when the connector %s', (_, page) => inRollbackTransaction(async (transaction) => {
    register({ page })
    await expect(connectorPage(transaction, 'acme', context)).rejects.toMatchObject({ reason: 'failed' })
  }))

  test('fails when the connector does not answer within 10 seconds', () => inRollbackTransaction(async (transaction) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const called = Promise.withResolvers<boolean>()
    register({ page: () => {
      called.resolve(true)
      return new Promise(() => {})
    } })
    let reason: string | undefined
    const page = connectorPage(transaction, 'acme', context).catch((error) => {
      reason = error.reason
    })
    await called.promise
    await vi.advanceTimersByTimeAsync(9_900)
    expect(reason).toBeUndefined()
    await vi.advanceTimersByTimeAsync(200)
    await page
    expect(reason).toBe('failed')
  }))

  test('does not know an unregistered connector or a scope it lacks', () => inRollbackTransaction(async (transaction) => {
    const page = vi.fn()
    register({ page })
    await expect(connectorPage(transaction, 'other', context)).rejects.toMatchObject({ reason: 'not_found' })
    await expect(connectorPage(transaction, 'acme', { ...context, scope: 'project' })).rejects.toMatchObject({ reason: 'not_found' })
    await expect(runConnectorAction(transaction, 'acme', { ...context, scope: 'project' }, input)).rejects.toMatchObject({ reason: 'not_found' })
    await expect(runConnectorWebhook(transaction, 'other', {}, '')).rejects.toMatchObject({ reason: 'not_found' })
    expect(page).not.toHaveBeenCalled()
  }))

  test('saves the secrets of every answer and never returns them', () => inRollbackTransaction(async (transaction) => {
    register({
      action: async ({ state }) => ({ secrets: { a: '1' }, redirect: { url: 'https://acme.test/new', fields: { state } } }),
      callback: async ({ query }) => ({ secrets: { b: query.code }, error: 'Almost' }),
      webhook: async ({ headers, body }) => ({ secrets: { c: headers.x + body }, status: 202 })
    })
    expect(await runConnectorAction(transaction, 'acme', context, input)).toEqual({ redirect: { url: 'https://acme.test/new', fields: { state: 'state' } } })
    expect(await runConnectorCallback(transaction, 'acme', context, { code: '2' })).toEqual({ error: 'Almost' })
    expect(await runConnectorWebhook(transaction, 'acme', { x: '3' }, '4')).toEqual({ status: 202 })
    expect(await readSecrets(transaction, 'acme')).toEqual({ a: '1', b: '2', c: '34' })
  }))

  test('saves nothing of an invalid answer', () => inRollbackTransaction(async (transaction) => {
    register({ action: async () => ({ secrets: { a: '1' }, redirect: { url: 'http://acme.test' } }) })
    await expect(runConnectorAction(transaction, 'acme', context, input)).rejects.toMatchObject({ reason: 'failed' })
    expect(await readSecrets(transaction, 'acme')).toEqual({})
  }))
})
