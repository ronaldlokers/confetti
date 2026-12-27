import type { Connector } from '#server/connectors'
import type { ConnectorButton, ConnectorNode, ConnectorPage, ConnectorRepository, ConnectorRequest } from '#shared/contracts/connectors'

import { GITHUB_WITHIN, installUrl, listPushable, MAX_REPOSITORIES, readApp, type App } from './api'
import { timeAgo } from './time-ago'
import { expiredLists, forgottenList, readList, storedList } from './repository-list'

// More would not fit on the page Confetti draws.
const MAX_CONNECTED = 50

const urlOf = (name: string) => `https://github.com/${name}`

function connectedOn(date: string, locale: string) {
  const thisYear = new Date(date).getFullYear() === new Date().getFullYear()
  return new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', year: thisYear ? undefined : 'numeric' }).format(new Date(date))
}

function readLine({ syncedAt, syncFailed }: ConnectorRepository, locale: string): ConnectorNode {
  if (syncFailed) {
    const text = syncedAt
      ? `Pull requests were last read ${timeAgo(syncedAt, locale)}. Reading them again failed.`
      : 'Older pull requests could not be read. New ones are still linked.'
    return { type: 'text', tone: 'error', text }
  }
  return { type: 'text', tone: 'neutral', text: syncedAt ? `Pull requests read ${timeAgo(syncedAt, locale)}` : 'Reading pull requests…' }
}

const repositoryRow = (repository: ConnectorRepository, { locale, canEdit }: ConnectorRequest): ConnectorNode => {
  const { id, name, connectedAt, connectedBy } = repository
  return { type: 'row', children: [
    { type: 'icon', name: 'i-tabler-book-2' },
    { type: 'stack', children: [
      { type: 'text', text: name },
      { type: 'text', tone: 'neutral', text: `Connected ${connectedOn(connectedAt, locale)}${connectedBy ? ` by ${connectedBy}` : ''}` },
      readLine(repository, locale)
    ] },
    ...canEdit
      ? [{ type: 'button', text: 'Disconnect', label: `Disconnect ${name}`, action: 'disconnect', params: { id }, tone: 'error', confirm: {
          title: `Disconnect ${name}?`,
          text: 'New pull requests are no longer linked. Existing links stay on their cards, marked disconnected.',
          button: 'Disconnect'
        } } as const]
      : []
  ] }
}

/** GitHub turns card keys into links itself, once an admin of the repository tells it how. */
function autolinks({ project, publicUrl, repositories }: ConnectorRequest): ConnectorNode[] {
  const prefix = `${project!.key}-`
  return [
    { type: 'heading', text: 'Link card keys on GitHub' },
    { type: 'stack', boxed: true, children: [
      { type: 'stack', children: [
        { type: 'text', text: `GitHub can turn keys such as ${prefix}12 into links to their cards.` },
        { type: 'text', tone: 'neutral', text: 'Add an autolink reference in the settings of each repository, choose Numeric, and copy these two values. You need to be an admin of the repository, and GitHub does not offer autolinks on every plan.' }
      ] },
      { type: 'copyField', label: 'Reference prefix', value: prefix },
      { type: 'copyField', label: 'Target URL', value: `${publicUrl}/cards/${prefix}<num>` },
      { type: 'stack', children: [
        { type: 'text', text: 'Autolink settings' },
        ...repositories.map(({ name }) => ({ type: 'link', text: name, href: `${urlOf(name)}/settings/key_links` } as const))
      ] }
    ] }
  ]
}

/** What someone chooses from after GitHub sent them back. Undefined when they did not just come from there. */
function chooseDialog(app: App, request: ConnectorRequest): ConnectorButton | undefined {
  const list = readList(request)
  if (!list) return undefined
  const connected = new Set(request.repositories.map(({ id }) => id))
  const options = list.filter(({ id }) => !connected.has(id)).map(({ id, name }) => ({ value: id, label: name }))
  const install = { type: 'link', text: 'Missing one? Install the app on more repositories', href: installUrl(app) } as const
  const title = 'Connect repositories'
  if (!options.length) {
    return { type: 'button', text: title, action: 'authorize', dialog: {
      title,
      text: list.length
        ? 'Every repository where the app is installed and you can push is connected already.'
        : 'There is no repository yet where the app is installed and you can push.',
      children: [install],
      button: 'Check again'
    } }
  }
  return { type: 'button', text: title, action: 'connect', dialog: {
    title,
    text: 'Repositories where the app is installed and you can push.',
    children: [
      { type: 'checkboxList', name: 'repositories', label: 'Repositories', options },
      ...list.length === MAX_REPOSITORIES ? [{ type: 'text', tone: 'neutral', text: `Only the first ${MAX_REPOSITORIES} are listed.` } as const] : [],
      install
    ],
    button: 'Connect'
  } }
}

export function projectPage(request: ConnectorRequest): ConnectorPage {
  const { secrets, repositories, canEdit } = request
  const app = readApp(secrets)
  const rows = repositories.map(repository => repositoryRow(repository, request))
  const children: ConnectorNode[] = app
    ? [
        { type: 'row', children: [
          { type: 'heading', text: 'Repositories' },
          ...canEdit ? [{ type: 'button', text: 'Connect repository', action: 'authorize', tone: 'primary', icon: 'i-tabler-plus' } as const] : []
        ] },
        { type: 'stack', boxed: true, children: rows.length
          ? rows
          : [{ type: 'emptyState', icon: 'i-tabler-git-pull-request', title: 'No repositories yet', text: `Connect one, then put a card key such as ${request.project!.key}-12 in a branch name or pull request title.` }] },
        ...rows.length ? [{ type: 'text', tone: 'neutral', text: 'Pull requests from before you connected a repository are linked too. That never moves cards.' } as const] : [],
        { type: 'cardMoves' }
      ]
    : [
        { type: 'notice', text: 'GitHub isn’t set up on this installation yet. An administrator can do that under Administration › GitHub.' },
        ...rows.length ? [{ type: 'heading', text: 'Repositories' } as const, { type: 'stack', boxed: true, children: rows } as const] : []
      ]
  return {
    description: 'Pull requests that name a card key show up on that card.',
    children: canEdit && rows.length ? [...children, ...autolinks(request)] : children,
    openDialog: app && canEdit ? chooseDialog(app, request) : undefined
  }
}

export async function projectAction(request: Parameters<Connector['action']>[0]) {
  const { action, params, values, secrets, state } = request
  if (action === 'disconnect') return { repositories: { disconnect: [params.id] } }

  const app = readApp(secrets)
  if (!app) return { error: 'GitHub isn’t set up on this installation yet.' }
  if (action === 'authorize') {
    return { redirect: { url: `https://github.com/login/oauth/authorize?${new URLSearchParams({ client_id: app.clientId, state })}` } }
  }
  if (action !== 'connect') throw new Error(`Unknown action ${action}`)

  const list = readList(request)
  if (!list) return { error: 'This list is too old. Close it and press Connect repository again.' }
  const chosen = list.filter(({ id }) => [values.repositories ?? []].flat().includes(id))
  if (!chosen.length) return { error: 'Choose at least one repository.' }
  if (new Set([...request.repositories, ...chosen].map(({ id }) => id)).size > MAX_CONNECTED) return { error: `A project can have up to ${MAX_CONNECTED} repositories.` }
  return { secrets: forgottenList(request), repositories: { connect: chosen.map(({ id, name }) => ({ id, name, url: urlOf(name) })) } }
}

export async function projectCallback(request: Parameters<Connector['callback']>[0]) {
  const app = readApp(request.secrets)
  if (!app) return { error: 'GitHub is not set up' }
  // No code when the person said no on GitHub.
  if (!request.query.code) return { error: 'GitHub sent no code' }
  const repositories = await listPushable(app, request.query.code, AbortSignal.timeout(GITHUB_WITHIN))
  return { secrets: { ...expiredLists(request.secrets), ...storedList(request, repositories) } }
}
