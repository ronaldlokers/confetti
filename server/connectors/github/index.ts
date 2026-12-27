import { createHmac, timingSafeEqual } from 'node:crypto'

import type { Connector } from '#server/connectors'
import type { ConnectorLinkResult, ConnectorNode, ConnectorPage, ConnectorRequest } from '#shared/contracts/connectors'

import { countRepositories, createApp, GITHUB_WITHIN, GitHubError, installUrl, listInstallations, readApp, readCommit, readPullRequest, type App } from './api'
import { projectAction, projectCallback, projectPage } from './project'
import { isPublicAddress } from './public-address'
import { expiredLists } from './repository-list'
import { readEvent } from './webhook'

// ponytail: English only, like the rest of Confetti; pick texts by request.locale once there are more languages.

const ICON = 'i-tabler-brand-github'
const SHOWN_ACCOUNTS = 20
const MAX_APP_NAME = 34
// With or without the page of its files or commits behind it.
const PULL_REQUEST_URL = /^(?:https?:\/\/)?(?:www\.)?github\.com\/([\w.-]+\/[\w.-]+)\/pull\/([1-9]\d{0,8})(?:[/?#].*)?$/i
const ORGANIZATION = /^[a-z\d](?:-?[a-z\d])*$/i

const settingsUrl = (app: App) => `https://github.com/${app.ownedByOrganization ? `organizations/${app.owner}/` : ''}settings/apps/${app.slug}`

function manifest(publicUrl: string) {
  const address = `${publicUrl}/api/connectors/github`
  return {
    // Unique on all of GitHub, and the person can still change it there.
    name: `Confetti ${new URL(publicUrl).hostname}`.slice(0, MAX_APP_NAME),
    url: publicUrl,
    hook_attributes: { url: `${address}/webhook`, active: true },
    redirect_url: `${address}/callback`,
    callback_urls: [`${address}/callback`],
    // A private app can only be installed on the account that owns it.
    public: true,
    default_permissions: { pull_requests: 'read', checks: 'read', statuses: 'read', metadata: 'read' },
    default_events: ['pull_request', 'pull_request_review', 'check_run', 'status']
  }
}

function setupPage(publicUrl: string): ConnectorNode[] {
  const reachable = isPublicAddress(publicUrl)
  return [
    ...reachable ? [] : [{ type: 'notice', tone: 'warning', text: `GitHub can’t reach this installation at ${publicUrl}. Set CONFETTI_URL to a public https address, then come back.` } as const],
    { type: 'stack', boxed: true, children: [
      { type: 'row', children: [
        { type: 'icon', name: ICON },
        { type: 'stack', children: [
          { type: 'text', text: 'Not set up' },
          { type: 'text', tone: 'neutral', text: 'Confetti creates its own GitHub App for this installation. GitHub asks you to confirm, then sends you back here. Nothing to copy or paste.' }
        ] }
      ] },
      { type: 'textField', name: 'organization', label: 'GitHub organization (optional)', placeholder: 'Leave empty for your own account' },
      { type: 'text', tone: 'neutral', text: 'The app only reads pull requests, checks, commit statuses and repository names.' },
      { type: 'row', children: [{ type: 'button', text: 'Set up GitHub', action: 'setup', tone: 'primary', icon: ICON, disabled: !reachable }] }
    ] }
  ]
}

function timeAgo(date: string, locale: string) {
  const format = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })
  const minutes = Math.round((Date.parse(date) - Date.now()) / 60_000)
  if (minutes > -1) return format.format(0, 'second')
  if (minutes > -60) return format.format(minutes, 'minute')
  if (minutes > -24 * 60) return format.format(Math.round(minutes / 60), 'hour')
  return format.format(Math.round(minutes / 60 / 24), 'day')
}

/** The accounts as GitHub knows them now, or why there are none to show. */
async function installedOn(app: App): Promise<{ accounts: string[], problem?: string }> {
  const signal = AbortSignal.timeout(GITHUB_WITHIN)
  try {
    const installations = await listInstallations(app, signal)
    const accounts = await Promise.all(installations.slice(0, SHOWN_ACCOUNTS).map(async ({ id, account }) => {
      const count = await countRepositories(app, id, signal)
      return count === undefined ? account : `${account} · ${count} ${count === 1 ? 'repository' : 'repositories'}`
    }))
    return { accounts: installations.length > SHOWN_ACCOUNTS ? [...accounts, 'And more'] : accounts }
  } catch (error) {
    const gone = error instanceof GitHubError && [401, 404].includes(error.status)
    if (!gone) console.warn('GitHub did not list the installations of the app:', error)
    return { accounts: [], problem: gone
      ? 'GitHub no longer accepts this app. It was probably deleted there. Remove it here, then set it up again.'
      : 'GitHub did not answer, so the accounts below are missing. Try again later.' }
  }
}

async function appPage(app: App, { secrets, locale }: ConnectorRequest): Promise<ConnectorNode[]> {
  const { accounts, problem } = await installedOn(app)
  const setUpOn = new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date(app.setUpAt))
  return [
    ...problem ? [{ type: 'notice', tone: 'warning', text: problem } as const] : [],
    { type: 'stack', boxed: true, children: [
      { type: 'row', children: [
        { type: 'icon', name: ICON },
        { type: 'stack', children: [
          { type: 'text', text: app.slug },
          { type: 'text', tone: 'neutral', text: `Set up ${setUpOn} by ${app.setUpBy}` },
          secrets.lastEventAt
            ? { type: 'text', tone: 'success', text: `Last event received ${timeAgo(secrets.lastEventAt, locale)}` }
            : { type: 'text', tone: 'neutral', text: 'No events received yet' }
        ] },
        { type: 'link', text: 'Open on GitHub', href: settingsUrl(app) }
      ] },
      { type: 'row', children: [
        { type: 'stack', children: [
          { type: 'text', text: 'Installed on' },
          ...(accounts.length ? accounts : [problem ? 'Unknown' : 'No accounts yet']).map(text => ({ type: 'text', tone: 'neutral', text } as const))
        ] },
        { type: 'link', text: accounts.length ? 'Install on more' : 'Install', href: installUrl(app) }
      ] },
      { type: 'row', children: [
        { type: 'stack', children: [
          { type: 'text', text: 'Remove the app' },
          { type: 'text', tone: 'neutral', text: 'Cards keep their pull request links, which stop updating.' }
        ] },
        { type: 'button', text: 'Remove', action: 'remove', tone: 'error', dialog: {
          title: 'Remove the GitHub App?',
          text: 'Every project loses its connected repositories. Cards keep their pull request links, marked disconnected. Delete the app on GitHub too: Confetti cannot do that for you.',
          children: [{ type: 'link', text: 'Delete it on GitHub', href: `${settingsUrl(app)}/advanced` }],
          button: 'Remove app'
        } }
      ] }
    ] }
  ]
}

function isSigned(body: string, signature: string | undefined, secret: string) {
  const expected = Buffer.from(`sha256=${createHmac('sha256', secret).update(body).digest('hex')}`)
  const given = Buffer.from(signature ?? '')
  return given.length === expected.length && timingSafeEqual(given, expected)
}

export const github: Connector = {
  id: 'github',
  name: 'GitHub',
  icon: ICON,
  scopes: ['admin', 'project'],
  pullRequestExample: 'https://github.com/owner/repo/pull/12',

  async page(request): Promise<ConnectorPage> {
    if (request.scope === 'project') return projectPage(request)
    const app = readApp(request.secrets)
    return {
      description: 'Connect pull requests to cards. Project owners then choose their repositories in project settings.',
      children: app ? await appPage(app, request) : setupPage(request.publicUrl)
    }
  },

  async action(request) {
    if (request.scope === 'project') return projectAction(request)
    const { action, values, secrets, publicUrl, state } = request
    if (action === 'remove') return { secrets: Object.fromEntries(Object.keys(secrets).map(name => [name, null])), repositories: { disconnect: 'all' } }
    if (action !== 'setup') throw new Error(`Unknown action ${action}`)

    if (readApp(secrets)) return { error: 'GitHub is already set up. Reload the page to see the app.' }
    if (!isPublicAddress(publicUrl)) return { error: 'GitHub can’t reach this installation.' }
    const organization = String(values.organization ?? '').trim()
    if (organization && !ORGANIZATION.test(organization)) return { error: 'Enter the organization as it is in its GitHub address, such as example-org.' }
    return { redirect: {
      url: `https://github.com/${organization ? `organizations/${organization}/` : ''}settings/apps/new?state=${encodeURIComponent(state)}`,
      fields: { manifest: JSON.stringify(manifest(publicUrl)) }
    } }
  },

  async callback(request) {
    if (request.scope === 'project') return projectCallback(request)
    const { query, secrets, user } = request
    // The address was opened twice, or someone else was faster. The app that works stays.
    if (readApp(secrets)) return {}
    if (!query.code) return { error: 'GitHub sent no code' }
    const app = await createApp(query.code, user.name, AbortSignal.timeout(GITHUB_WITHIN))
    return { secrets: { app: JSON.stringify(app), lastEventAt: null } }
  },

  async webhook({ headers, body, secrets }) {
    const app = readApp(secrets)
    if (!app || !isSigned(body, headers['x-hub-signature-256'], app.webhookSecret)) return { status: 401 }
    return {
      status: 202,
      secrets: { ...expiredLists(secrets), lastEventAt: new Date().toISOString() },
      delivery: headers['x-github-delivery'],
      ...readEvent(headers['x-github-event'], body)
    }
  },

  async refresh({ target, secrets }) {
    const app = readApp(secrets)
    const [, repository, kind, value] = target.match(/^([\w.-]+\/[\w.-]+)([#@])(\w+)$/) ?? []
    if (!app || !repository) return {}
    const signal = AbortSignal.timeout(GITHUB_WITHIN)
    if (kind === '@') return { pullRequests: await readCommit(app, repository, value!, signal) }
    const pullRequest = await readPullRequest(app, repository, Number(value), signal)
    return { pullRequests: pullRequest ? [pullRequest] : [] }
  },

  async pullRequest({ url, repositories, secrets }): Promise<ConnectorLinkResult> {
    const [, name, number] = url.match(PULL_REQUEST_URL) ?? []
    if (!name) return {}
    // ponytail: by the name it had when it was connected; look it up by id once people rename repositories.
    const repository = repositories.find(repository => repository.name.toLowerCase() === name.toLowerCase())
    if (!repository) return { problem: 'not_connected' }
    const app = readApp(secrets)
    if (!app) throw new Error('GitHub is not set up')
    const pullRequest = await readPullRequest(app, repository.name, Number(number), AbortSignal.timeout(GITHUB_WITHIN))
    return pullRequest ? { pullRequest } : { problem: 'not_found' }
  }
}
