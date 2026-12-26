import { createSign } from 'node:crypto'

import { z } from 'zod'

import { pullRequestOf, pullSchema } from './webhook'

const API = 'https://api.github.com'
// Confetti waits 10 seconds for an answer. Giving up earlier leaves time to show the page without GitHub.
export const GITHUB_WITHIN = 7_000

/** What Confetti keeps of its GitHub App, in one secret. */
export const appSchema = z.object({
  id: z.number(),
  slug: z.string().min(1),
  /** The account the app was made on. */
  owner: z.string().min(1),
  ownedByOrganization: z.boolean(),
  privateKey: z.string().min(1),
  webhookSecret: z.string().min(1),
  clientId: z.string().min(1),
  clientSecret: z.string().min(1),
  setUpAt: z.string(),
  setUpBy: z.string()
})
export type App = z.infer<typeof appSchema>

/** Undefined when it was never set up, or when CONFETTI_AUTH_SECRET changed. */
export const readApp = (secrets: Record<string, string>) => secrets.app ? appSchema.parse(JSON.parse(secrets.app)) : undefined

export const installUrl = (app: App) => `https://github.com/apps/${app.slug}/installations/new`

export class GitHubError extends Error {
  constructor(readonly status: number, reason?: string) {
    super(`GitHub answered ${reason ?? status}`)
  }
}

interface Options { signal: AbortSignal, method?: 'GET' | 'POST', token?: string, form?: Record<string, string> }

/** `path` may be a whole address: signing in goes through github.com itself. */
async function request<T>(schema: z.ZodType<T>, path: string, { signal, method = 'GET', token, form }: Options) {
  const response = await fetch(new URL(path, API), {
    method,
    signal,
    body: form && new URLSearchParams(form),
    headers: {
      'accept': form ? 'application/json' : 'application/vnd.github+json',
      'user-agent': 'Confetti',
      'x-github-api-version': '2022-11-28',
      ...token && { authorization: `Bearer ${token}` }
    }
  })
  if (!response.ok) throw new GitHubError(response.status)
  return schema.parse(await response.json())
}

/** Proves to GitHub that this is the app. Dated a minute back, because the clocks may differ. */
function appToken({ clientId, privateKey }: App) {
  const now = Math.floor(Date.now() / 1000)
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')
  const data = `${part({ alg: 'RS256', typ: 'JWT' })}.${part({ iss: clientId, iat: now - 60, exp: now + 300 })}`
  return `${data}.${createSign('RSA-SHA256').update(data).sign(privateKey, 'base64url')}`
}

const createdAppSchema = z.object({
  id: z.number(),
  slug: z.string(),
  owner: z.object({ login: z.string(), type: z.string() }),
  pem: z.string(),
  webhook_secret: z.string(),
  client_id: z.string(),
  client_secret: z.string()
})

/** Exchanges the code GitHub sends the person back with for the new app. A code works once. */
export async function createApp(code: string, setUpBy: string, signal: AbortSignal): Promise<App> {
  const created = await request(createdAppSchema, `/app-manifests/${encodeURIComponent(code)}/conversions`, { signal, method: 'POST' })
  return appSchema.parse({
    id: created.id,
    slug: created.slug,
    owner: created.owner.login,
    ownedByOrganization: created.owner.type === 'Organization',
    privateKey: created.pem,
    webhookSecret: created.webhook_secret,
    clientId: created.client_id,
    clientSecret: created.client_secret,
    setUpAt: new Date().toISOString(),
    setUpBy
  })
}

const installationsSchema = z.array(z.object({ id: z.number(), account: z.object({ login: z.string() }) }))

/** The accounts the app is installed on. Throws a GitHubError with 401 or 404 when the app no longer exists. */
export async function listInstallations(app: App, signal: AbortSignal) {
  // ponytail: the first 100 only; follow the pages once an app has more accounts than that.
  const installations = await request(installationsSchema, '/app/installations?per_page=100', { signal, token: appToken(app) })
  return installations.map(({ id, account }) => ({ id, account: account.login }))
}

async function installationToken(app: App, installationId: number, signal: AbortSignal) {
  const { token } = await request(z.object({ token: z.string() }), `/app/installations/${installationId}/access_tokens`, { signal, method: 'POST', token: appToken(app) })
  return token
}

/** Undefined when the repository, given as `owner/name`, has no pull request with this number. */
export async function readPullRequest(app: App, repository: string, number: number, signal: AbortSignal) {
  const { id } = await request(z.object({ id: z.number() }), `/repos/${repository}/installation`, { signal, token: appToken(app) })
  const token = await installationToken(app, id, signal)
  try {
    return pullRequestOf(await request(pullSchema, `/repos/${repository}/pulls/${number}`, { signal, token }))
  } catch (error) {
    if (error instanceof GitHubError && error.status === 404) return undefined
    throw error
  }
}

/** How many repositories an installation covers, undefined when GitHub does not say, as for a suspended one. */
export async function countRepositories(app: App, installationId: number, signal: AbortSignal) {
  try {
    const token = await installationToken(app, installationId, signal)
    const { total_count: count } = await request(z.object({ total_count: z.number() }), '/installation/repositories?per_page=1', { signal, token })
    return count
  } catch {
    return undefined
  }
}

const MAX_PAGES = 10
/** The most repositories one person gets to choose from. */
export const MAX_REPOSITORIES = 500

const userTokenSchema = z.object({ access_token: z.string().optional(), error: z.string().optional() })
const userInstallationsSchema = z.object({ installations: z.array(z.object({ id: z.number() })) })
const repositoriesSchema = z.object({ repositories: z.array(z.object({
  id: z.number(),
  full_name: z.string(),
  permissions: z.object({ push: z.boolean() }).optional()
})) })

export interface Repository { id: string, name: string }

async function pushableOn(installationId: number, token: string, signal: AbortSignal) {
  const found: Repository[] = []
  try {
    for (let page = 1; page <= MAX_PAGES; page++) {
      const { repositories } = await request(repositoriesSchema, `/user/installations/${installationId}/repositories?per_page=100&page=${page}`, { signal, token })
      found.push(...repositories.filter(({ permissions }) => permissions?.push).map(({ id, full_name: name }) => ({ id: String(id), name })))
      if (repositories.length < 100) break
    }
  } catch (error) {
    // Suspended, or an organization that wants a single sign-on first. The others still count.
    if (!(error instanceof GitHubError && [403, 404].includes(error.status))) throw error
  }
  return found
}

/**
 * The repositories where the app is installed and the person can push, by name. Their token is only used here and
 * never leaves this function.
 */
export async function listPushable({ clientId, clientSecret }: App, code: string, signal: AbortSignal): Promise<Repository[]> {
  const { access_token: token, error } = await request(userTokenSchema, 'https://github.com/login/oauth/access_token', {
    signal, method: 'POST', form: { client_id: clientId, client_secret: clientSecret, code }
  })
  if (!token) throw new GitHubError(200, error ?? 'without a token')
  // ponytail: the first 100 accounts and 1,000 repositories of each; follow the rest once someone has more.
  const { installations } = await request(userInstallationsSchema, '/user/installations?per_page=100', { signal, token })
  const found = await Promise.all(installations.map(({ id }) => pushableOn(id, token, signal)))
  return found.flat().sort((a, b) => a.name.localeCompare(b.name)).slice(0, MAX_REPOSITORIES)
}
