import { createHash, randomBytes, randomUUID } from 'node:crypto'

import { and, eq, inArray } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, inject, test } from 'vitest'

import { user } from '#server/database/schema/auth'
import { connectedRepository } from '#server/database/schema/connected-repository'
import { personalAccessToken, tokenProject } from '#server/database/schema/personal-access-token'
import { projectAgent } from '#server/database/schema/project-agent'
import { projectMember } from '#server/database/schema/project-member'
import { statuses } from '#server/openapi/document'
import { operations, responseSchemas } from '#server/openapi/operations'
import { roleAllows, type ProjectMemberRole } from '#shared/constants/project'
import { accessRules, type AccessFixture, type AccessRequest, type AccessRule } from '~~/test/access-rules'
import { setupE2e } from '~~/test/e2e'
import { database, registerCleanup, type CreatedRows } from '~~/test/e2e-cleanup'
import { uniquePrefix } from '~~/test/helpers/prefix'

// Every API route, called as every kind of person with a session and with an API token. What a route allows is
// written down in test/access-rules.ts; a route that is not there fails test/access-rules.unit.spec.ts.

type Created = { id: string, key: string, agent: { userId: string }, items: { id: string }[] }
type Actor = { name: string, role: ProjectMemberRole | null, cookie: string, token: string }

const names = ['owner', 'member', 'viewer', 'removed', 'outsider', 'stranger'] as const
const taken: Record<(typeof names)[number], CreatedRows> = { owner: {}, member: {}, viewer: {}, removed: {}, outsider: {}, stranger: {} }
let remaining = 0
// One test per route, so the rows live until the last one is done.
for (const name of [...names].reverse()) registerCleanup(() => remaining === 0 ? taken[name] : {})

await setupE2e()

const host = inject('e2eHost')
const url = (path: string) => new URL('/api/' + path, host)

// Sign-up and sign-in are rate limited and every e2e file shares the limit, so wait it out.
async function authenticate(path: string, body: object) {
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(url(path), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    if (response.status === 429 && attempt < 8) {
      await new Promise(resolve => setTimeout(resolve, 5000))
      continue
    }
    expect(response.status, path).toBe(200)
    return response.headers.getSetCookie().map(line => line.split(';')[0]).join('; ')
  }
}

async function register(name: string) {
  const account = { name, email: `${randomUUID()}@example.com`, password: 'confetti-test-password' }
  await authenticate('auth/sign-up/email', account)
  const cookie = await authenticate('auth/sign-in/email', { email: account.email, password: account.password })
  const [row] = await database.select({ id: user.id }).from(user).where(eq(user.email, account.email))
  return { id: row!.id, email: account.email, cookie }
}

async function issueToken(ownerId: string, projectId: string) {
  const secret = `cft_${randomBytes(32).toString('base64url')}`
  const [row] = await database.insert(personalAccessToken).values({
    ownerId, name: 'Access', expiresAt: new Date(Date.now() + 3_600_000), prefix: secret.slice(0, 12), tokenHash: createHash('sha256').update(secret).digest('hex')
  }).returning({ id: personalAccessToken.id })
  await database.insert(tokenProject).values({ tokenId: row!.id, projectId, read: true, write: true })
  return secret
}

let projectId = ''
let actors: Actor[] = []
let anonymous: Actor
let ownerCookie = ''
let strangerId = ''

async function asOwner(method: string, path: string, body?: object) {
  const response = await fetch(url(path), { method, headers: { 'cookie': ownerCookie, 'content-type': 'application/json' }, body: body && JSON.stringify(body) })
  if (!response.ok) throw new Error(`${method} ${path} answered ${response.status}: ${await response.text()}`)
  return await response.json() as Created
}

const unique = () => randomUUID().slice(0, 8)
const fixture = (): AccessFixture => {
  const card = async () => (await asOwner('POST', `v1/projects/${projectId}/cards`, { title: 'Fixture' })).key
  const comment = async () => {
    const key = await card()
    return { key, id: (await asOwner('POST', `v1/cards/${key}/comments`, { body: 'Fixture' })).id }
  }
  const pullRequestUrl = async () => {
    const externalId = unique()
    await database.insert(connectedRepository).values({ connectorId: 'fixture', projectId, externalId, name: 'example/repository', url: 'https://fixture.example/repository' })
    return `https://fixture.example/${externalId}/pull/1`
  }
  return {
    projectId,
    card,
    pullRequestUrl,
    pullRequest: async () => {
      const key = await card()
      return { key, id: (await asOwner('POST', `v1/cards/${key}/pull-requests`, { url: await pullRequestUrl() })).id }
    },
    epic: async () => (await asOwner('POST', `v1/projects/${projectId}/epics`, { title: 'Fixture' })).key,
    task: async () => (await asOwner('POST', `v1/cards/${await card()}/tasks`, { title: 'Fixture' })).key,
    comment,
    label: async () => (await asOwner('POST', `v1/projects/${projectId}/labels`, { name: unique() })).id,
    field: async () => (await asOwner('POST', `v1/projects/${projectId}/custom-fields`, { name: unique(), type: 'text' })).id,
    status: async () => (await asOwner('POST', `v1/projects/${projectId}/statuses`, { name: unique(), category: 'todo' })).id,
    cardType: async () => {
      const name = unique().slice(0, 40)
      return (await asOwner('POST', `v1/projects/${projectId}/card-types`, { level: 'issue', name, pluralName: name, icon: 'star', color: 'blue' })).id
    },
    section: async () => (await asOwner('POST', `v1/projects/${projectId}/sections`, { name: unique() })).key,
    // Only a connector connects one, after the person signed in at its service.
    repository: async () => {
      const [row] = await database.insert(connectedRepository).values({ connectorId: 'fixture', projectId, externalId: unique(), name: 'example/repository', url: 'https://fixture.example/repository' })
        .returning({ id: connectedRepository.id })
      return row!.id
    },
    invite: async () => (await asOwner('POST', `v1/projects/${projectId}/invites`, { role: 'viewer', expiresInDays: 7, maxUses: 1 })).id,
    agent: async () => (await asOwner('POST', `v1/projects/${projectId}/agents`, { name: unique(), role: 'viewer' })).agent.userId,
    link: async () => {
      const [key, target] = [await card(), await card()]
      await asOwner('POST', `v1/cards/${key}/links`, { target, kind: 'relates_to' })
      const links = await asOwner('GET', `v1/cards/${key}/links`) as unknown as { id: string }[]
      return { key, id: links[0]!.id }
    },
    reminder: async () => {
      const key = await card()
      return { key, id: (await asOwner('POST', `v1/cards/${key}/reminders`, { at: '2030-01-01T09:00:00Z', timeZone: 'UTC' })).id }
    },
    member: async () => {
      await database.insert(projectMember).values({ projectId, userId: strangerId, role: 'viewer' }).onConflictDoNothing()
      return strangerId
    },
    stranger: strangerId,
    fieldIds: async () => (await asOwner('GET', `v1/projects/${projectId}/custom-fields`)).items.map(item => item.id),
    statusIds: async () => (await asOwner('GET', `v1/projects/${projectId}/statuses`)).items.map(item => item.id),
    cardTypeIds: async () => (await asOwner('GET', `v1/projects/${projectId}/card-types?archived=true`)).items.map(item => item.id)
  }
}

beforeAll(async () => {
  const people = new Map<string, Awaited<ReturnType<typeof register>>>()
  for (const name of names) {
    const person = await register(name)
    people.set(name, person)
    taken[name] = { email: person.email, userId: person.id }
  }
  const [owner, member, viewer, removed, outsider, stranger] = names.map(name => people.get(name)!)
  ownerCookie = owner!.cookie
  strangerId = stranger!.id

  const created = await asOwner('POST', 'v1/projects', { name: 'Access', prefix: uniquePrefix() })
  projectId = created.id
  taken.owner.projectId = projectId
  await database.insert(projectMember).values([
    { projectId, userId: member!.id, role: 'member' },
    { projectId, userId: viewer!.id, role: 'viewer' },
    { projectId, userId: removed!.id, role: 'viewer' }
  ])
  const tokens = await Promise.all([removed, outsider, viewer, member, owner].map(person => issueToken(person!.id, projectId)))
  // The removed member keeps a session and a token, and the project forgets them.
  await database.delete(projectMember).where(and(eq(projectMember.projectId, projectId), eq(projectMember.userId, removed!.id)))

  const [removedToken, outsiderToken, viewerToken, memberToken, ownerToken] = tokens
  actors = [
    { name: 'outsider', role: null, cookie: outsider!.cookie, token: outsiderToken! },
    { name: 'removed member', role: null, cookie: removed!.cookie, token: removedToken! },
    { name: 'viewer', role: 'viewer', cookie: viewer!.cookie, token: viewerToken! },
    { name: 'member', role: 'member', cookie: member!.cookie, token: memberToken! },
    { name: 'owner', role: 'owner', cookie: owner!.cookie, token: ownerToken! }
  ]
  anonymous = { name: 'nobody', role: null, cookie: '', token: '' }
  remaining = Object.keys(accessRules).length
}, 180_000)

afterAll(async () => {
  // Agents are accounts of their own.
  if (!projectId) return
  const agents = await database.select({ userId: projectAgent.userId }).from(projectAgent).where(eq(projectAgent.projectId, projectId))
  if (!agents.length) return
  const ids = agents.map(agent => agent.userId)
  await database.delete(projectAgent).where(inArray(projectAgent.userId, ids))
  await database.delete(user).where(inArray(user.id, ids))
})

function call(request: AccessRequest, headers: Record<string, string>) {
  return fetch(url(request.path), {
    method: request.method,
    headers: { ...headers, 'content-type': 'application/json' },
    body: request.body && JSON.stringify(request.body)
  })
}

/** What an answer has that the OpenAPI document does not say, undefined when they agree or the route is not documented. */
function undocumented(file: string, status: number, text: string) {
  const operation = operations[file]
  if (!operation) return
  if (!statuses(file, operation).includes(status)) return `status ${status} is not in the OpenAPI document`
  const schema = responseSchemas[status < 300 ? operation.response! : 'Error']
  if (!schema) return text ? 'a body the OpenAPI document does not mention' : undefined
  const { error } = schema.safeParse(JSON.parse(text))
  return error && `not the documented body: ${error.message}`
}

/** The status a route has to answer, or 'allowed'. */
function expectation(rule: Extract<AccessRule, { access: 'project' }>, actor: Actor, credential: 'session' | 'token', method: AccessRequest['method']): number | 'allowed' {
  if (credential === 'token' && rule.session) return 403
  if (!actor.role) return 404
  // A Viewer's token only reads, also where a Viewer may write with a session.
  if (credential === 'token' && actor.role === 'viewer' && method !== 'GET') return 403
  return roleAllows(actor.role, rule.minimum) ? 'allowed' : 403
}

describe('access by role', { timeout: 120_000 }, () => {
  test.each(Object.entries(accessRules))('%s', async (file, rule) => {
    try {
      const request = await rule.request(fixture())
      const problems: string[] = []
      const check = async (who: Actor, credential: 'session' | 'token' | 'none', wanted: number | 'allowed', strict = false) => {
        const headers: Record<string, string> = credential === 'session' ? { cookie: who.cookie } : credential === 'token' ? { authorization: `Bearer ${who.token}` } : {}
        const response = await call(request, headers)
        const { status } = response
        const text = await response.text()
        const accepted = rule.access === 'project' || rule.access === 'account' ? rule.accept ?? [] : []
        const fine = wanted === 'allowed'
          ? (strict ? status < 300 || accepted.includes(status) : ![401, 403].includes(status) && status < 500)
          // A route that answers a list for a stranger must answer an empty one.
          : wanted === 404 && credential === 'session' && rule.access === 'project' && rule.emptyForStrangers ? status === 200 && text === '[]' : status === wanted
        const difference = undocumented(file, status, text)
        if (difference) problems.push(`${request.method} ${request.path}: ${difference}`)
        if (!fine) problems.push(`${who.name} with ${credential}: ${request.method} ${request.path} answered ${status} ${text.slice(0, 120)}, expected ${wanted === 'allowed' ? (strict ? '2xx' : 'not 401/403') : wanted}`)
      }

      if (rule.access === 'public') {
        const response = await call(request, {})
        expect(response.status, 'without signing in').toBeLessThan(401)
        expect(undocumented(file, response.status, await response.text())).toBeUndefined()
      } else if (rule.access === 'browser') {
        await check(anonymous, 'none', 401)
        await check(actors[4]!, 'token', 401)
      } else if (rule.access === 'account') {
        await check(anonymous, 'none', 401)
        // The tokens here have no extra permission.
        if (rule.token === true) {
          await check(actors[4]!, 'session', 'allowed', true)
          await check(actors[4]!, 'token', 'allowed', true)
        } else {
          await check(actors[4]!, 'token', 403)
          // For the document's sake; the live stream does not end.
          if (request.method === 'GET' && file !== 'v1/live.get.ts') await check(actors[4]!, 'session', 'allowed', true)
        }
      } else {
        await check(anonymous, 'none', 401)
        // What is refused goes first: an allowed call may change what the next one finds.
        const calls = (['session', 'token'] as const).flatMap(credential => actors.map(actor => ({ actor, credential, wanted: expectation(rule, actor, credential, request.method) })))
        calls.sort((a, b) => Number(a.wanted === 'allowed') - Number(b.wanted === 'allowed'))
        let first = true
        for (const { actor, credential, wanted } of calls) {
          await check(actor, credential, wanted, wanted === 'allowed' && first)
          if (wanted === 'allowed') first = false
        }
      }
      expect(problems).toEqual([])
    } finally {
      remaining--
    }
  })
})
