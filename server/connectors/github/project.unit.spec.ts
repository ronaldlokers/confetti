import { randomUUID } from 'node:crypto'

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { user } from '#server/database/schema/auth'
import { connectorSecret } from '#server/database/schema/connector-secret'
import { connectedRepository } from '#server/database/schema/connected-repository'
import { project } from '#server/database/schema/project'
import { connectorPage, runConnectorAction, runConnectorCallback, type ConnectorContext } from '#server/services/connectors/connectors'
import { readSecrets, saveSecrets } from '#server/services/connectors/secrets'
import { synced } from '#server/services/connectors/sync'
import type { ConnectorValues } from '#shared/contracts/connectors'
import { inRollbackTransaction, type DatabaseTransaction } from '~~/test/helpers/database'
import { uniquePrefix } from '~~/test/helpers/prefix'

// Runs through the services, so Confetti's checks and the stored secrets take part. GitHub is a fake fetch.

const app = JSON.stringify({
  id: 7, slug: 'confetti-example', owner: 'example-org', ownedByOrganization: true, privateKey: 'pem', webhookSecret: 'hook-secret',
  clientId: 'Iv1.abc', clientSecret: 'client-secret', setUpAt: '2026-12-01T10:00:00.000Z', setUpBy: 'Ada'
})

type Answer = { status?: number, body?: unknown }
let answers: Record<string, Answer>
const github = vi.fn<typeof fetch>(async (input, init) => {
  const { host, pathname, searchParams } = new URL(String(input))
  const page = searchParams.get('page')
  const answer = answers[`${init?.method} ${host}${pathname}${page && page !== '1' ? ` ${page}` : ''}`]
  if (!answer) throw new Error(`Unexpected request ${init?.method} ${input}`)
  return Response.json(answer.body ?? {}, { status: answer.status ?? 200 })
})
const repository = (id: number, name: string, push = true) => ({ id, full_name: name, permissions: { push } })
const reposOf = (installation: number) => `GET api.github.com/user/installations/${installation}/repositories`

beforeEach(() => {
  answers = {
    'POST github.com/login/oauth/access_token': { body: { access_token: 'user-token' } },
    'GET api.github.com/user/installations': { body: { installations: [{ id: 1 }, { id: 2 }] } },
    [reposOf(1)]: { body: { repositories: [repository(11, 'org/web'), repository(12, 'org/read-only', false), repository(13, 'org/api')] } },
    [reposOf(2)]: { body: { repositories: [repository(21, 'bo/garlands')] } }
  }
  github.mockClear()
  vi.stubGlobal('fetch', github)
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function seed(database: DatabaseTransaction) {
  const people = ['Ada', 'Bo'].map(name => ({ id: randomUUID(), name }))
  await database.insert(user).values(people.map(person => ({ ...person, email: `${person.id}@example.com` })))
  const [ada, bo] = people as [ConnectorContext['user'], ConnectorContext['user']]
  const [created] = await database.insert(project).values({ name: 'Party', ownerId: ada.id, prefix: uniquePrefix() }).returning()
  await saveSecrets(database, 'github', { app })
  const context: ConnectorContext = {
    scope: 'project', locale: 'en', publicUrl: 'https://confetti.example.com', canEdit: true, user: ada,
    project: { id: created!.id, key: created!.prefix, name: 'Party' }
  }
  const page = async (changes: Partial<ConnectorContext> = {}) => connectorPage(database, 'github', { ...context, ...changes })
  return {
    bo, context, page,
    draw: async (changes: Partial<ConnectorContext> = {}) => JSON.stringify(await page(changes)),
    act: (action: string, values: ConnectorValues = {}, params: Record<string, string> = {}, changes: Partial<ConnectorContext> = {}) =>
      runConnectorAction(database, 'github', { ...context, ...changes }, { action, params, values, state: 'signed.state' }).finally(synced),
    comeBack: (query: Record<string, string> = { code: 'the-code' }, changes: Partial<ConnectorContext> = {}) =>
      runConnectorCallback(database, 'github', { ...context, ...changes }, query)
  }
}

/** What the dialog offers. */
const offered = ({ openDialog }: Awaited<ReturnType<typeof connectorPage>>) =>
  openDialog?.dialog?.children.flatMap(node => node.type === 'checkboxList' ? node.options.map(({ label }) => label) : [])

describe('choosing repositories', () => {
  test('sends the owner to GitHub, and offers what they can push to on return', () => inRollbackTransaction(async (database) => {
    const { act, comeBack, page } = await seed(database)
    expect(await act('authorize')).toEqual({ redirect: { url: 'https://github.com/login/oauth/authorize?client_id=Iv1.abc&state=signed.state' } })
    expect((await page()).openDialog).toBeUndefined()

    expect(await comeBack()).toEqual({})
    const [, exchange] = github.mock.calls[0]!
    expect(Object.fromEntries(exchange!.body as URLSearchParams)).toEqual({ client_id: 'Iv1.abc', client_secret: 'client-secret', code: 'the-code' })
    expect(github.mock.calls.slice(1).map(([, init]) => new Headers(init!.headers).get('authorization'))).toEqual(Array(3).fill('Bearer user-token'))
    const drawn = await page()
    expect(offered(drawn)).toEqual(['bo/garlands', 'org/api', 'org/web'])
    expect(JSON.stringify(drawn.openDialog)).toContain('https://github.com/apps/confetti-example/installations/new')
  }))

  test('never stores the token, and encrypts the list', () => inRollbackTransaction(async (database) => {
    const { comeBack } = await seed(database)
    await comeBack()
    const secrets = JSON.stringify(await readSecrets(database, 'github'))
    expect(secrets).toContain('org/web')
    expect(secrets).not.toContain('user-token')
    expect(JSON.stringify(await database.select().from(connectorSecret))).not.toContain('org/web')
  }))

  test('connects what was chosen, and nothing that was not offered', () => inRollbackTransaction(async (database) => {
    const { act, comeBack, page, draw } = await seed(database)
    await comeBack()
    expect(await act('connect', { repositories: ['12', '999'] })).toEqual({ error: 'Choose at least one repository.' })
    expect(await act('connect', { repositories: ['11', '12', '999'] })).toEqual({})
    const drawn = await draw()
    expect(drawn).toContain('org/web')
    expect(drawn).toContain('by Ada')
    expect(drawn).not.toContain('org/read-only')
    // The list is used up.
    expect((await page()).openDialog).toBeUndefined()
    expect(await act('connect', { repositories: ['13'] })).toEqual({ error: expect.stringContaining('too old') })

    await comeBack()
    expect(offered(await page())).toEqual(['bo/garlands', 'org/api'])
  }))

  test('the list is for that person in that project only, for ten minutes', () => inRollbackTransaction(async (database) => {
    const { act, comeBack, page, bo, context } = await seed(database)
    vi.useFakeTimers({ toFake: ['Date'] })
    await comeBack()
    for (const changes of [{ user: bo }, { project: { ...context.project!, id: randomUUID() } }, { canEdit: false }]) {
      expect((await page(changes)).openDialog, JSON.stringify(changes)).toBeUndefined()
    }
    expect(await act('connect', { repositories: ['11'] }, {}, { user: bo })).toEqual({ error: expect.stringContaining('too old') })

    vi.advanceTimersByTime(10 * 60_000 - 1)
    expect((await page()).openDialog).toBeDefined()
    vi.advanceTimersByTime(1)
    expect((await page()).openDialog).toBeUndefined()
    expect(await act('connect', { repositories: ['11'] })).toEqual({ error: expect.stringContaining('too old') })

    // The next person to come back clears it away.
    await comeBack(undefined, { user: bo })
    expect(Object.keys(await readSecrets(database, 'github')).sort()).toEqual(['app', `repositories ${context.project!.id} ${bo.id}`])
  }))

  test('follows the pages, and skips an account that keeps the person out', () => inRollbackTransaction(async (database) => {
    const { comeBack, page } = await seed(database)
    answers[reposOf(1)] = { body: { repositories: Array.from({ length: 100 }, (_, id) => repository(id + 100, `org/r${id}`, id === 0)) } }
    answers[`${reposOf(1)} 2`] = { body: { repositories: [repository(300, 'org/last')] } }
    answers[reposOf(2)] = { status: 403 }
    await comeBack()
    expect(offered(await page())).toEqual(['org/last', 'org/r0'])
  }))

  test('offers to check again when there is nothing left to connect', () => inRollbackTransaction(async (database) => {
    const { comeBack, page } = await seed(database)
    answers['GET api.github.com/user/installations'] = { body: { installations: [] } }
    await comeBack()
    expect((await page()).openDialog).toMatchObject({ action: 'authorize', dialog: { button: 'Check again', text: expect.stringContaining('no repository yet') } })
  }))

  test('stops at 50 repositories in a project', () => inRollbackTransaction(async (database) => {
    const { act, comeBack, page } = await seed(database)
    const ids = Array.from({ length: 51 }, (_, id) => id + 100)
    answers[reposOf(1)] = { body: { repositories: ids.map(id => repository(id, `org/r${id}`)) } }
    await comeBack()
    expect(await act('connect', { repositories: ids.map(String) })).toEqual({ error: 'A project can have up to 50 repositories.' })
    expect(await act('connect', { repositories: ids.slice(1).map(String) })).toEqual({})
    // The fullest page still fits the limits of a connector page.
    await comeBack()
    expect(await act('connect', { repositories: ['100'] })).toEqual({ error: 'A project can have up to 50 repositories.' })
    expect((await page()).children.length).toBeGreaterThan(0)
  }))

  test.each<[string, Record<string, string>, Answer]>([
    ['the person said no', { error: 'access_denied' }, {}],
    ['GitHub refuses the code', { code: 'old' }, { body: { error: 'bad_verification_code' } }],
    ['GitHub fails', { code: 'the-code' }, { status: 503 }]
  ])('stores nothing when %s', (_, query, answer) => inRollbackTransaction(async (database) => {
    const { comeBack } = await seed(database)
    answers['POST github.com/login/oauth/access_token'] = answer
    const outcome = await comeBack(query).catch(error => ({ error: error.reason }))
    expect(outcome).toEqual({ error: expect.any(String) })
    expect(Object.keys(await readSecrets(database, 'github'))).toEqual(['app'])
  }))
})

describe('the project page', () => {
  test('tells the owner how to link card keys on GitHub', () => inRollbackTransaction(async (database) => {
    const { act, comeBack, page, draw, context } = await seed(database)
    expect(await draw()).toContain('No repositories yet')
    expect(await draw()).not.toContain('copyField')
    await comeBack()
    await act('connect', { repositories: ['11', '13'] })

    const { key } = context.project!
    const flat = JSON.stringify((await page()).children)
    expect(flat).toContain(JSON.stringify({ type: 'copyField', label: 'Reference prefix', value: `${key}-` }))
    expect(flat).toContain(JSON.stringify({ type: 'copyField', label: 'Target URL', value: `https://confetti.example.com/cards/${key}-<num>` }))
    for (const name of ['org/web', 'org/api']) expect(flat).toContain(`https://github.com/${name}/settings/key_links`)
    expect(flat).toContain('does not offer autolinks on every plan')
  }))

  test('shows a member the repositories and nothing to change', () => inRollbackTransaction(async (database) => {
    const { act, comeBack, draw } = await seed(database)
    await comeBack()
    await act('connect', { repositories: ['11'] })
    const drawn = await draw({ canEdit: false })
    expect(drawn).toContain('org/web')
    for (const text of ['"button"', 'copyField', 'key_links']) expect(drawn).not.toContain(text)
  }))

  test('says when the pull requests of a repository were last read', () => inRollbackTransaction(async (database) => {
    const { act, comeBack, draw } = await seed(database)
    expect(await draw()).not.toContain('never moves cards')
    await comeBack()
    await act('connect', { repositories: ['11'] })
    const after = async (values: { syncedAt: Date | null, syncFailed: boolean }) => {
      await database.update(connectedRepository).set(values)
      return draw()
    }
    expect(await after({ syncedAt: null, syncFailed: false })).toContain('Reading pull requests…')
    expect(await after({ syncedAt: null, syncFailed: true })).toContain('Older pull requests could not be read.')
    expect(await after({ syncedAt: new Date(Date.now() - 5 * 60_000), syncFailed: false })).toContain('Pull requests read 5 minutes ago')
    expect(await after({ syncedAt: new Date(Date.now() - 5 * 60_000), syncFailed: true })).toContain('Pull requests were last read 5 minutes ago. Reading them again failed.')
    expect(await draw()).toContain('never moves cards')
  }))

  test('disconnects one repository', () => inRollbackTransaction(async (database) => {
    const { act, comeBack, draw } = await seed(database)
    await comeBack()
    await act('connect', { repositories: ['11', '13'] })
    expect(await act('disconnect', {}, { id: '11' })).toEqual({})
    expect(await draw()).not.toContain('org/web')
    expect(await draw()).toContain('org/api')
  }))

  test('removing the app disconnects every repository and forgets the lists', () => inRollbackTransaction(async (database) => {
    const { act, comeBack, draw } = await seed(database)
    await comeBack()
    await act('connect', { repositories: ['11'] })
    await comeBack()
    expect(await act('remove', {}, {}, { scope: 'admin', project: null })).toEqual({})
    expect(await readSecrets(database, 'github')).toEqual({})
    const drawn = await draw()
    expect(drawn).toContain('isn’t set up')
    expect(drawn).not.toContain('org/web')
    expect(await act('authorize')).toEqual({ error: expect.stringContaining('isn’t set up') })
    expect(await comeBack()).toEqual({ error: expect.any(String) })
  }))
})
