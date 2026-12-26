import { createSign } from 'node:crypto'

import { z } from 'zod'

const API = 'https://api.github.com'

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

export class GitHubError extends Error {
  constructor(readonly status: number) {
    super(`GitHub answered ${status}`)
  }
}

interface Options { signal: AbortSignal, method?: 'GET' | 'POST', token?: string }

async function request<T>(schema: z.ZodType<T>, path: string, { signal, method = 'GET', token }: Options) {
  const response = await fetch(`${API}${path}`, {
    method,
    signal,
    headers: {
      'accept': 'application/vnd.github+json',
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

/** How many repositories an installation covers, undefined when GitHub does not say, as for a suspended one. */
export async function countRepositories(app: App, installationId: number, signal: AbortSignal) {
  try {
    const { token } = await request(z.object({ token: z.string() }), `/app/installations/${installationId}/access_tokens`, { signal, method: 'POST', token: appToken(app) })
    const { total_count: count } = await request(z.object({ total_count: z.number() }), '/installation/repositories?per_page=1', { signal, token })
    return count
  } catch {
    return undefined
  }
}
