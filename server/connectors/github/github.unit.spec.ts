import { createHmac, generateKeyPairSync, randomUUID, verify } from 'node:crypto'

import { isNull } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { github as connector } from '#server/connectors/github'
import { isPublicAddress } from '#server/connectors/github/public-address'
import { readEvent } from '#server/connectors/github/webhook'
import { user } from '#server/database/schema/auth'
import { connectedRepository } from '#server/database/schema/connected-repository'
import { project } from '#server/database/schema/project'
import { connectorPage, runConnectorAction, runConnectorCallback, runConnectorWebhook, type ConnectorContext } from '#server/services/connectors/connectors'
import { readSecrets } from '#server/services/connectors/secrets'
import { synced } from '#server/services/connectors/sync'
import { inRollbackTransaction, type DatabaseTransaction } from '~~/test/helpers/database'
import { uniquePrefix } from '~~/test/helpers/prefix'

// Runs through the services, so Confetti's checks of every answer and the stored secrets take part. GitHub is a fake fetch.

const context: ConnectorContext = { scope: 'admin', locale: 'en', publicUrl: 'https://confetti.example.com', canEdit: true, project: null, user: { id: 'ada', name: 'Ada' } }
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const pem = privateKey.export({ type: 'pkcs1', format: 'pem' }).toString()
const created = {
  id: 7, slug: 'confetti-example', owner: { login: 'example-org', type: 'Organization' }, pem,
  webhook_secret: 'hook-secret', client_id: 'Iv1.abc', client_secret: 'client-secret'
}

type Answer = { status?: number, body?: unknown } | Error
let answers: Record<string, Answer>
const github = vi.fn<typeof fetch>(async (input, init) => {
  const { pathname } = new URL(String(input))
  const answer = answers[`${init?.method} ${pathname}`]
  if (!answer) throw new Error(`Unexpected request ${init?.method} ${input}`)
  if (answer instanceof Error) throw answer
  return Response.json(answer.body ?? {}, { status: answer.status ?? 200 })
})

beforeEach(() => {
  answers = {
    'POST /app-manifests/the-code/conversions': { status: 201, body: created },
    'GET /app/installations': { body: [{ id: 1, account: { login: 'example-org' } }, { id: 2, account: { login: 'sanne' } }] },
    'POST /app/installations/1/access_tokens': { status: 201, body: { token: 'token-1' } },
    'POST /app/installations/2/access_tokens': { status: 403 },
    'GET /installation/repositories': { body: { total_count: 4 } }
  }
  github.mockClear()
  vi.stubGlobal('fetch', github)
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

const act = (database: DatabaseTransaction, action: string, values = {}, changes: Partial<ConnectorContext> = {}) =>
  runConnectorAction(database, 'github', { ...context, ...changes }, { action, params: {}, values, state: 'signed.state' }).finally(synced)
const setUp = (database: DatabaseTransaction) => runConnectorCallback(database, 'github', context, { code: 'the-code' })
const draw = async (database: DatabaseTransaction, changes: Partial<ConnectorContext> = {}) =>
  JSON.stringify(await connectorPage(database, 'github', { ...context, ...changes }))
const sign = (body: string, secret = 'hook-secret') => `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`

describe('reading the pull requests of a repository', () => {
  const secrets = { app: JSON.stringify({
    id: 7, slug: 'confetti-example', owner: 'example-org', ownedByOrganization: true, privateKey: pem, webhookSecret: 'hook-secret', clientId: 'Iv1.abc', clientSecret: 'client-secret',
    setUpAt: '2026-01-01T10:00:00Z', setUpBy: 'Ada'
  }) }
  const closed = (number: number, updatedAt: string) => ({
    id: number, number, html_url: `https://github.com/example-org/confetti/pull/${number}`, title: 'Tidy up', body: null, state: 'closed', draft: false, merged_at: updatedAt,
    updated_at: updatedAt, base: { ref: 'main', repo: { id: 5, full_name: 'example-org/confetti', default_branch: 'main' } }, head: { ref: 'feat/x', sha: 'abc', repo: { id: 5 } }
  })
  const read = (changes: { open: boolean, cursor?: string }) => connector.sync({ repository: { id: '5', name: 'example-org/confetti' }, since: '2026-06-01T00:00:00Z', secrets, ...changes }) as
    Promise<{ pullRequests: { id: string, mergedAt?: string }[], next?: string }>
  const asked = () => github.mock.calls.map(([url]) => new URL(String(url))).filter(url => url.pathname.endsWith('/pulls')).map(url => url.search)

  beforeEach(() => {
    answers['GET /repos/example-org/confetti/installation'] = { body: { id: 1 } }
  })

  test('reads the open ones first, then what was closed since', async () => {
    answers['GET /repos/example-org/confetti/pulls'] = { body: [] }
    expect(await read({ open: true })).toEqual({ pullRequests: [], next: 'rest:1' })
    expect(await read({ open: true, cursor: 'rest:1' })).toEqual({ pullRequests: [] })
    expect(asked()).toEqual(['?state=open&per_page=10&page=1', '?state=closed&sort=updated&direction=desc&per_page=20&page=1'])
  })

  test('asks for the next page until one changed before the given time', async () => {
    const full = Array.from({ length: 20 }, (_, index) => closed(index + 1, '2026-07-01T00:00:00Z'))
    answers['GET /repos/example-org/confetti/pulls'] = { body: full }
    const page = await read({ open: false })
    expect(page.next).toBe('rest:2')
    expect(page.pullRequests[0]).toMatchObject({ id: '1', mergedAt: '2026-07-01T00:00:00Z' })
    answers['GET /repos/example-org/confetti/pulls'] = { body: [...full.slice(1), closed(30, '2026-05-01T00:00:00Z')] }
    const last = await read({ open: false, cursor: 'rest:2' })
    expect(last.next).toBeUndefined()
    expect(last.pullRequests).toHaveLength(19)
    expect(asked()).toEqual(['?state=all&sort=updated&direction=desc&per_page=20&page=1', '?state=all&sort=updated&direction=desc&per_page=20&page=2'])
  })

  test('fails when GitHub takes no more requests for now', async () => {
    answers['GET /repos/example-org/confetti/pulls'] = { body: [{ ...closed(1, '2026-07-01T00:00:00Z'), state: 'open', merged_at: null }] }
    for (const path of ['check-runs', 'status']) answers[`GET /repos/example-org/confetti/commits/abc/${path}`] = { status: 429 }
    answers['GET /repos/example-org/confetti/pulls/1/reviews'] = { status: 429 }
    await expect(read({ open: true })).rejects.toMatchObject({ status: 429 })
  })
})

describe('setting up the app', () => {
  test('sends the administrator to GitHub with a manifest that only reads', () => inRollbackTransaction(async (database) => {
    const { redirect } = await act(database, 'setup')
    expect(redirect!.url).toBe('https://github.com/settings/apps/new?state=signed.state')
    expect(JSON.parse(redirect!.fields!.manifest!)).toEqual({
      name: 'Confetti confetti.example.com',
      url: 'https://confetti.example.com',
      hook_attributes: { url: 'https://confetti.example.com/api/connectors/github/webhook', active: true },
      redirect_url: 'https://confetti.example.com/api/connectors/github/callback',
      callback_urls: ['https://confetti.example.com/api/connectors/github/callback'],
      public: true,
      default_permissions: { pull_requests: 'read', checks: 'read', statuses: 'read', metadata: 'read' },
      default_events: ['pull_request', 'pull_request_review', 'check_run', 'status']
    })
  }))

  test('keeps the name within the limit of GitHub', () => inRollbackTransaction(async (database) => {
    const { redirect } = await act(database, 'setup', {}, { publicUrl: `https://${'a'.repeat(40)}.example.com` })
    expect(JSON.parse(redirect!.fields!.manifest!).name).toHaveLength(34)
  }))

  test('can make an organization the owner, and refuses what is not a name', () => inRollbackTransaction(async (database) => {
    expect((await act(database, 'setup', { organization: ' example-org ' })).redirect!.url)
      .toBe('https://github.com/organizations/example-org/settings/apps/new?state=signed.state')
    expect(await act(database, 'setup', { organization: '../evil?x=' })).toEqual({ error: expect.stringContaining('example-org') })
  }))

  test('says why it is unavailable when GitHub cannot reach Confetti', () => inRollbackTransaction(async (database) => {
    const local = { publicUrl: 'http://localhost:3000' }
    expect(await draw(database, local)).toMatch(/can’t reach this installation at http:\/\/localhost:3000.*"disabled":true/)
    expect(await act(database, 'setup', {}, local)).toEqual({ error: expect.any(String) })
    expect(await draw(database)).toMatch(/Not set up.*"disabled":false/)
  }))

  test('stores the app that GitHub created, encrypted', () => inRollbackTransaction(async (database) => {
    expect(await setUp(database)).toEqual({})
    const { app } = await readSecrets(database, 'github')
    expect(JSON.parse(app!)).toEqual({
      id: 7, slug: 'confetti-example', owner: 'example-org', ownedByOrganization: true, privateKey: pem,
      webhookSecret: 'hook-secret', clientId: 'Iv1.abc', clientSecret: 'client-secret', setUpAt: expect.any(String), setUpBy: 'Ada'
    })
  }))

  test('stores nothing when GitHub refuses the code or sends none', () => inRollbackTransaction(async (database) => {
    answers['POST /app-manifests/the-code/conversions'] = { status: 404 }
    await expect(setUp(database)).rejects.toMatchObject({ reason: 'failed' })
    expect(await runConnectorCallback(database, 'github', context, {})).toEqual({ error: expect.any(String) })
    expect(await readSecrets(database, 'github')).toEqual({})
  }))

  test('keeps the app that is there', () => inRollbackTransaction(async (database) => {
    await setUp(database)
    const before = await readSecrets(database, 'github')
    answers['POST /app-manifests/the-code/conversions'] = { status: 201, body: { ...created, slug: 'second' } }
    expect(await setUp(database)).toEqual({})
    expect(await act(database, 'setup')).toEqual({ error: expect.stringContaining('already') })
    expect(await readSecrets(database, 'github')).toEqual(before)
  }))
})

describe('the app page', () => {
  test('shows the app and where it is installed, without its keys', () => inRollbackTransaction(async (database) => {
    await setUp(database)
    const page = await draw(database)
    for (const text of ['confetti-example', 'by Ada', '"example-org · 4 repositories"', '"sanne"', 'No events received yet',
      'https://github.com/organizations/example-org/settings/apps/confetti-example"', 'https://github.com/apps/confetti-example/installations/new']) {
      expect(page).toContain(text)
    }
    for (const secret of ['PRIVATE KEY', 'hook-secret', 'client-secret', 'token-1']) expect(page).not.toContain(secret)
  }))

  test('signs in to GitHub as the app', () => inRollbackTransaction(async (database) => {
    await setUp(database)
    await draw(database)
    const [, init] = github.mock.calls.find(([url]) => String(url).includes('/app/installations?'))!
    const [head, payload, signature] = new Headers(init!.headers).get('authorization')!.replace('Bearer ', '').split('.')
    expect(verify('RSA-SHA256', Buffer.from(`${head}.${payload}`), publicKey, Buffer.from(signature!, 'base64url'))).toBe(true)
    const { iss, iat, exp } = JSON.parse(Buffer.from(payload!, 'base64url').toString())
    expect(iss).toBe('Iv1.abc')
    // GitHub refuses more than ten minutes.
    expect(exp - iat).toBeLessThanOrEqual(600)
  }))

  test.each<[string, Answer, string]>([
    ['was deleted on GitHub', { status: 404 }, 'no longer accepts this app'],
    ['cannot be checked because GitHub fails', { status: 503 }, 'did not answer'],
    ['cannot be checked because GitHub is unreachable', new TypeError('fetch failed'), 'did not answer']
  ])('still shows and removes an app that %s', (_, answer, notice) => inRollbackTransaction(async (database) => {
    await setUp(database)
    answers['GET /app/installations'] = answer
    const page = await draw(database)
    expect(page).toContain(notice)
    expect(page).toContain('"action":"remove"')
  }))

  test('starts over after the app is removed', () => inRollbackTransaction(async (database) => {
    await setUp(database)
    await runConnectorWebhook(database, 'github', { 'x-hub-signature-256': sign('{}') }, '{}')
    expect(await act(database, 'remove')).toEqual({})
    expect(await readSecrets(database, 'github')).toEqual({})
    expect(await draw(database)).toContain('Not set up')
  }))

  test('asks to set up again after CONFETTI_AUTH_SECRET changed', () => inRollbackTransaction(async (database) => {
    await setUp(database)
    vi.stubEnv('CONFETTI_AUTH_SECRET', 'another-secret-of-at-least-32-characters')
    expect(await draw(database)).toContain('Not set up')
    await setUp(database)
    expect(await draw(database)).toContain('confetti-example')
  }))
})

describe('webhooks', () => {
  test('records an event with a valid signature', () => inRollbackTransaction(async (database) => {
    await setUp(database)
    expect(await runConnectorWebhook(database, 'github', { 'x-hub-signature-256': sign('{"a":  1}') }, '{"a":  1}')).toEqual({ status: 202 })
    expect(await draw(database)).toContain('Last event received now')
  }))

  test('refuses any other signature and records nothing', () => inRollbackTransaction(async (database) => {
    expect(await runConnectorWebhook(database, 'github', { 'x-hub-signature-256': sign('{}') }, '{}')).toEqual({ status: 401 })
    await setUp(database)
    for (const signature of [undefined, '', 'sha256=', sign('{}', 'other'), sign('{ }')]) {
      const headers: Record<string, string> = signature === undefined ? {} : { 'x-hub-signature-256': signature }
      expect(await runConnectorWebhook(database, 'github', headers, '{}')).toEqual({ status: 401 })
    }
    expect(await readSecrets(database, 'github')).not.toHaveProperty('lastEventAt')
  }))
})

describe('what an event means', () => {
  const pull = {
    id: 99, number: 7, html_url: 'https://github.com/example-org/confetti/pull/7', title: 'CF-1', body: null as string | null,
    state: 'open', draft: false, merged_at: null as string | null, updated_at: '2026-01-01T10:00:00Z', base: { ref: 'develop', repo: { id: 5, full_name: 'example-org/confetti', default_branch: 'main' } }, head: { ref: 'feat/x', sha: 'abc', repo: { id: 5 } as { id: number } | null }
  }
  const read = (event: string, payload: object) => readEvent(event, JSON.stringify(payload))
  const readPull = (changes: Partial<typeof pull>) => read('pull_request', { action: 'edited', repository: { id: 5, full_name: 'example-org/confetti' }, pull_request: { ...pull, ...changes } }).pullRequest

  test('reads a pull request', () => {
    expect(readPull({ body: 'Closes CF-2' })).toEqual({
      repositoryId: '5', id: '99', number: 7, url: pull.html_url, title: 'CF-1', description: 'Closes CF-2', branch: 'feat/x', base: 'develop', defaultBranch: 'main', head: 'abc', state: 'open', fork: false, updatedAt: pull.updated_at
    })
    expect(readPull({})!.description).toBe('')
  })

  test.each([
    [{ draft: true }, 'draft'],
    [{ state: 'closed', draft: true }, 'closed'],
    [{ state: 'closed', merged_at: '2026-01-01T10:00:00Z' }, 'merged']
  ])('%j is %s', (changes, state) => {
    expect(readPull(changes)!.state).toBe(state)
  })

  test.each([[{ id: 6 }], [null]])('a branch in repository %j is a fork', (repo) => {
    expect(readPull({ head: { ref: 'main', sha: 'abc', repo } })!.fork).toBe(true)
  })

  test('disconnects only repositories that were removed', () => {
    const repositories = [{ id: 5 }, { id: 6 }]
    expect(read('installation', { action: 'deleted', repositories })).toEqual({ disconnect: ['5', '6'] })
    for (const action of ['created', 'suspend', 'new_permissions_accepted']) expect(read('installation', { action, repositories })).toEqual({})
    expect(read('installation_repositories', { action: 'removed', repositories_removed: [{ id: 5 }], repositories_added: [] })).toEqual({ disconnect: ['5'] })
    expect(read('check_run', { repository: { id: 5, full_name: 'o/r' }, check_run: { head_sha: 'abc' } })).toEqual({ refresh: { repositoryId: '5', targets: ['o/r@abc'] } })
    expect(read('status', { repository: { id: 5, full_name: 'o/r' }, sha: 'abc' })).toEqual({ refresh: { repositoryId: '5', targets: ['o/r@abc'] } })
  })

  test('reaches Confetti through a signed message, once per delivery', () => inRollbackTransaction(async (database) => {
    await setUp(database)
    const deliver = (repository: number) => {
      const body = JSON.stringify({ action: 'deleted', repositories: [{ id: repository }] })
      return runConnectorWebhook(database, 'github', { 'x-hub-signature-256': sign(body), 'x-github-event': 'installation', 'x-github-delivery': 'd-1' }, body)
    }
    const id = randomUUID()
    await database.insert(user).values({ id, name: 'Ada', email: `${id}@example.com` })
    const [created] = await database.insert(project).values({ ownerId: id, name: 'One', prefix: uniquePrefix() }).returning()
    await database.insert(connectedRepository).values(['5', '6'].map(externalId => ({ connectorId: 'github', projectId: created!.id, externalId, name: externalId, url: 'https://github.com/x' })))
    const connected = async () => (await database.select().from(connectedRepository).where(isNull(connectedRepository.disconnectedAt))).map(({ externalId }) => externalId)

    expect(await deliver(5)).toEqual({ status: 202 })
    expect(await connected()).toEqual(['6'])
    expect(await deliver(6)).toEqual({ status: 202 })
    expect(await connected()).toEqual(['6'])
  }))
})

describe('a pasted link', () => {
  const pull = {
    id: 99, number: 7, html_url: 'https://github.com/example-org/confetti/pull/7', title: 'Tidy up', body: null, state: 'open', draft: false, merged_at: null,
    updated_at: '2026-01-01T10:00:00Z', base: { ref: 'main', repo: { id: 5, full_name: 'example-org/confetti', default_branch: 'main' } }, head: { ref: 'feat/x', sha: 'abc', repo: { id: 6 } }
  }
  const repositories = [{ id: '5', name: 'example-org/confetti', url: 'https://github.com/example-org/confetti', connectedAt: '2026-01-01T10:00:00Z', connectedBy: null, syncedAt: null, syncFailed: false }]
  const secrets = { app: JSON.stringify({
    id: 7, slug: 'confetti-example', owner: 'example-org', ownedByOrganization: true, privateKey: pem, webhookSecret: 'hook-secret', clientId: 'Iv1.abc', clientSecret: 'client-secret',
    setUpAt: '2026-01-01T10:00:00Z', setUpBy: 'Ada'
  }) }
  const paste = (url: string) => connector.pullRequest({ url, repositories, secrets })

  beforeEach(() => {
    answers['GET /repos/example-org/confetti/installation'] = { body: { id: 1 } }
    answers['GET /repos/example-org/confetti/pulls/7'] = { body: pull }
  })

  test.each([
    'https://github.com/example-org/confetti/pull/7',
    'http://www.github.com/Example-Org/Confetti/pull/7/files?w=1#diff',
    'github.com/example-org/confetti/pull/7#issuecomment-1'
  ])('%s is fetched as the app of that repository', async (url) => {
    expect(await paste(url)).toEqual({ pullRequest: {
      repositoryId: '5', id: '99', number: 7, url: pull.html_url, title: 'Tidy up', description: '', branch: 'feat/x', base: 'main', defaultBranch: 'main', head: 'abc', state: 'open', fork: true, updatedAt: pull.updated_at
    } })
    expect(new Headers(github.mock.calls.at(-1)![1]!.headers).get('authorization')).toBe('Bearer token-1')
  })

  const reading = () => connector.refresh({ target: 'example-org/confetti@abc', secrets })
  test.each([
    [[['completed', 'failure'], ['in_progress', null]], [], 'failing', [['APPROVED', 'ada'], ['COMMENTED', 'ada'], ['CHANGES_REQUESTED', 'reader'], ['CHANGES_REQUESTED', 'stranger']], 'approved'],
    [[['completed', 'skipped'], ['queued', null]], [], 'running', [['CHANGES_REQUESTED', 'ada'], ['APPROVED', 'grace']], 'changes_requested'],
    [[['completed', 'neutral']], ['success'], 'passing', [['CHANGES_REQUESTED', 'ada'], ['DISMISSED', 'ada'], ['APPROVED', 'reader']], 'none'],
    [[], [], 'none', [], 'none']
  ] as const)('runs %j and statuses %j are %s', async (runs, statuses, checks, reviews, review) => {
    answers['GET /repos/example-org/confetti/commits/abc/pulls'] = { body: [pull, { ...pull, id: 100, head: { ...pull.head, sha: 'newer' } },
      { ...pull, id: 101, base: { ref: 'main', repo: { id: 8, full_name: 'upstream/confetti', default_branch: 'main' } } }] }
    for (const [login, permission] of [['ada', 'admin'], ['grace', 'write'], ['reader', 'read']]) {
      answers[`GET /repos/example-org/confetti/collaborators/${login}/permission`] = { body: { permission } }
    }
    answers['GET /repos/example-org/confetti/collaborators/stranger/permission'] = { status: 404 }
    answers['GET /repos/example-org/confetti/commits/abc/check-runs'] = { body: { check_runs: runs.map(([status, conclusion]) => ({ status, conclusion })) } }
    answers['GET /repos/example-org/confetti/commits/abc/status'] = { body: { state: statuses[0] ?? 'pending', total_count: statuses.length } }
    answers['GET /repos/example-org/confetti/pulls/7/reviews'] = { body: reviews.map(([state, login]) => ({ state, user: { login } })) }
    expect(await reading()).toMatchObject({ pullRequests: [{ id: '99', checks, review }] })
    expect((await reading() as { pullRequests: unknown[] }).pullRequests).toHaveLength(1)
  })

  test.each([
    'https://github.com/example-org/confetti/issues/7',
    'https://github.com/example-org/confetti/pull/7x',
    'https://github.com/example-org/confetti',
    'https://github.com.evil.example/example-org/confetti/pull/7',
    'https://evil.example/github.com/example-org/confetti/pull/7'
  ])('%s is not a pull request on GitHub', async (url) => {
    expect(await paste(url)).toEqual({})
    expect(github).not.toHaveBeenCalled()
  })

  test('asks nothing about a repository that is not connected', async () => {
    expect(await paste('https://github.com/example-org/other/pull/7')).toEqual({ problem: 'not_connected' })
    expect(github).not.toHaveBeenCalled()
  })

  test('only a missing pull request is not found', async () => {
    answers['GET /repos/example-org/confetti/pulls/7'] = { status: 404 }
    expect(await paste(pull.html_url)).toEqual({ problem: 'not_found' })
    // The app is no longer on the repository.
    answers['GET /repos/example-org/confetti/installation'] = { status: 404 }
    await expect(paste(pull.html_url)).rejects.toThrow('GitHub answered 404')
  })
})

test.each([
  ['https://confetti.example.com', true],
  ['https://8.8.8.8', true],
  ['https://[2606:4700::1111]', true],
  ['http://confetti.example.com', false],
  ['https://localhost:3000', false],
  ['https://confetti', false],
  ['https://confetti.lan', false],
  ['https://confetti.home.arpa', false],
  ['https://192.168.1.4', false],
  ['https://172.20.0.2', false],
  ['https://127.0.0.1', false],
  ['https://[::1]', false],
  ['https://[fd00::1]', false]
])('GitHub can reach %s: %s', (url, expected) => {
  expect(isPublicAddress(url)).toBe(expected)
})
