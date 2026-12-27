import { randomUUID } from 'node:crypto'

import { and, eq, inArray, isNull, lt, sql } from 'drizzle-orm'

import type { Connector } from '#connectors'
import type { Database } from '#server/database'
import { user } from '#server/database/schema/auth'
import { card } from '#server/database/schema/card'
import { connectedRepository } from '#server/database/schema/connected-repository'
import { connectorDelivery } from '#server/database/schema/connector-delivery'
import { domainEvent } from '#server/database/schema/domain-event'
import { project } from '#server/database/schema/project'
import { cardPullRequest, pullRequest } from '#server/database/schema/pull-request'
import { applyRules, type CardMove } from './card-moves'
import type { PullRequestAction } from '#shared/contracts/card-timeline'
import type { ConnectorPullRequest, PullRequestState } from '#shared/contracts/connectors'

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0]

type CardEvent = Omit<typeof domainEvent.$inferInsert, 'actorId'>

const KEEP_DELIVERIES = 7 * 24 * 60 * 60_000
const MAX_CARDS = 50
/** A change older than this is history: it updates the link and the state, and moves nothing. */
const STILL_NEWS = 24 * 60 * 60_000

/** `never`: the backfill. `recent`: a catch-up, which may find a change long after it happened. */
export type Moves = 'never' | 'recent'

/** False when this message was handled before. */
export async function rememberDelivery(transaction: Transaction, connectorId: string, id: string) {
  await transaction.delete(connectorDelivery).where(lt(connectorDelivery.receivedAt, new Date(Date.now() - KEEP_DELIVERIES)))
  const added = await transaction.insert(connectorDelivery).values({ connectorId, id }).onConflictDoNothing().returning({ id: connectorDelivery.id })
  return added.length > 0
}

/**
 * The numbers of the cards that a pull request names, and whether it drives them: by a key in the title or the branch,
 * or after a closing word in the description. Any other key in the description only links.
 */
export function namedCards(prefix: string, { title, branch, description, fork }: Pick<ConnectorPullRequest, 'title' | 'branch' | 'description' | 'fork'>) {
  const found = new Map<number, boolean>()
  const search = (text: string, always: boolean) => {
    const keys = new RegExp(`(?<![a-z0-9])((?:close[sd]?|fix(?:e[sd])?|resolve[sd]?):?\\s+)?${prefix}-([1-9]\\d{0,8})(?![a-z0-9])`, 'gi')
    for (const [, closing, number] of text.matchAll(keys)) {
      const drives = !fork && (always || closing !== undefined)
      found.set(Number(number), drives || (found.get(Number(number)) ?? false))
    }
  }
  search(title, true)
  search(branch, true)
  // Templates explain themselves in comments, which nobody sees. One that is never closed runs to the end.
  search(description.replace(/<!--[\s\S]*?(?:-->|$)/g, ' '), false)
  return new Map([...found].sort((a, b) => Number(b[1]) - Number(a[1])).slice(0, MAX_CARDS))
}

/** The timeline line for a new state on a card that was linked already. None when nothing worth telling changed. */
function changeOf(before: PullRequestState | undefined, now: PullRequestState): PullRequestAction | undefined {
  if (before === now) return undefined
  if (now === 'merged' || now === 'closed') return now
  // Back to draft is not worth a line, unless it was closed.
  return now === 'open' || before === 'closed' ? 'opened' : undefined
}

/** The user that a connector's changes are made by. It has no account, so it cannot sign in. */
async function botOf(transaction: Transaction, { id, name }: Pick<Connector, 'id' | 'name'>) {
  await transaction.insert(user)
    .values({ id: `connector-${id}`, name, email: `connector-${randomUUID()}@connectors.invalid`, connectorId: id })
    .onConflictDoNothing()
  const [bot] = await transaction.select({ id: user.id }).from(user).where(eq(user.connectorId, id))
  return bot!.id
}

/**
 * Saves the pull request in every project that uses its repository, and links it to the cards it names there.
 * With `only`, in that one connected repository: a project reads its history for itself.
 */
export async function savePullRequest(transaction: Transaction, connector: Pick<Connector, 'id' | 'name'>, given: ConnectorPullRequest, { only, moves: moving }: { only?: string, moves?: Moves } = {}) {
  const repositories = () => transaction
    .select({ id: connectedRepository.id, name: connectedRepository.name, projectId: project.id, prefix: project.prefix })
    .from(connectedRepository)
    .innerJoin(project, eq(project.id, connectedRepository.projectId))
    .where(and(
      eq(connectedRepository.connectorId, connector.id),
      eq(connectedRepository.externalId, given.repositoryId),
      isNull(connectedRepository.disconnectedAt),
      isNull(project.archivedAt),
      only ? eq(connectedRepository.id, only) : undefined
    ))
  // Every project lock in id order, as card links take them, and only then read what the locks protect.
  const projectIds = (await repositories()).map(({ projectId }) => projectId).sort()
  for (const id of projectIds) await transaction.execute(sql`select pg_advisory_xact_lock(hashtext(${id}))`)

  const events: CardEvent[] = []
  const moves: CardMove[] = []
  for (const repository of await repositories()) {
    if (!projectIds.includes(repository.projectId)) continue
    const saved = await saveInProject(transaction, repository, given, moving)
    events.push(...saved.events)
    moves.push(...saved.moves)
  }
  await saveEventsOfBot(transaction, connector, events)
  await applyBotRules(transaction, connector, moves)
}

export async function applyBotRules(transaction: Transaction, connector: Pick<Connector, 'id' | 'name'>, moves: CardMove[]) {
  if (moves.length) await applyRules(transaction, await botOf(transaction, connector), moves)
}

export async function saveEventsOfBot(transaction: Transaction, connector: Pick<Connector, 'id' | 'name'>, events: CardEvent[]) {
  if (!events.length) return
  const actorId = await botOf(transaction, connector)
  await transaction.insert(domainEvent).values(events.map(event => ({ ...event, actorId })))
}

export interface ProjectRepository { id: string, name: string, projectId: string, prefix: string }

/** The timeline line of a card about one of its pull requests. */
export const pullRequestEvent = (
  repository: Omit<ProjectRepository, 'id'>, card: { id: string, number: number }, action: PullRequestAction,
  { number, title, url }: Pick<ConnectorPullRequest, 'number' | 'title' | 'url'>
): CardEvent => ({
  projectId: repository.projectId,
  aggregateType: 'card',
  aggregateId: card.id,
  type: 'card.pull_request.changed',
  version: 1,
  payload: { key: `${repository.prefix}-${card.number}`, action, repository: repository.name, number, title, url }
})

/** Expects the project's lock. Returns the events to save, and the cards whose status may follow. */
export async function saveInProject(transaction: Transaction, repository: ProjectRepository, given: ConnectorPullRequest, moving?: Moves) {
  const { id: externalId, number, url, title, branch, base, defaultBranch, state, head, checks, review } = given
  const updatedAt = new Date(given.updatedAt)
  const [before] = await transaction.select({ state: pullRequest.state, head: pullRequest.head, updatedAt: pullRequest.updatedAt }).from(pullRequest)
    .where(and(eq(pullRequest.repositoryId, repository.id), eq(pullRequest.externalId, externalId)))
  // The same time is not older: two changes can fall in one second.
  if (before && before.updatedAt > updatedAt) return { events: [], moves: [] }

  // What is left out stays, except that the checks of an earlier commit say nothing about a new one.
  const values = { number, url, title, branch, base, defaultBranch, state, head, review, updatedAt, checks: checks ?? (before && before.head !== head ? 'none' as const : undefined) }
  const [saved] = await transaction.insert(pullRequest).values({ repositoryId: repository.id, externalId, ...values })
    .onConflictDoUpdate({ target: [pullRequest.repositoryId, pullRequest.externalId], set: values }).returning({ id: pullRequest.id })
  const pullRequestId = saved!.id

  const named = namedCards(repository.prefix, given)
  const wanted = named.size
    ? await transaction.select({ id: card.id, number: card.number }).from(card)
        .where(and(eq(card.projectId, repository.projectId), inArray(card.number, [...named.keys()]), isNull(card.archivedAt)))
    : []
  // Links of archived cards stay as they are.
  const linked = await transaction.select({ id: card.id, number: card.number, drives: cardPullRequest.drives, origin: cardPullRequest.origin, awaitsReport: cardPullRequest.awaitsReport }).from(cardPullRequest)
    .innerJoin(card, eq(card.id, cardPullRequest.cardId))
    .where(and(eq(cardPullRequest.pullRequestId, pullRequestId), isNull(card.archivedAt)))

  const lines: { card: { id: string, number: number }, action: PullRequestAction }[] = []
  const moves: CardMove[] = []
  const change = changeOf(before?.state, state)
  // An edit of a pull request merged long ago, which Confetti never saw, must not look like a merge.
  const happened = state === 'merged' && given.mergedAt ? new Date(given.mergedAt) : moving ? updatedAt : undefined
  const news = moving !== 'never' && !(happened && happened.getTime() < Date.now() - STILL_NEWS)
  // What a person added stays without a key, and what they removed stays away with one.
  const byHand = linked.filter(({ id, origin }) => origin === 'hand' && !wanted.some(card => card.id === id))
  for (const current of [...wanted, ...byHand]) {
    const link = linked.find(({ id }) => id === current.id)
    if (link?.origin === 'removed') continue
    const drives = link?.origin === 'hand' ? link.drives : named.get(current.number)!
    // The event that was still to come when someone pasted the link.
    const late = !!link?.awaitsReport && named.get(current.number) === true
    const caughtUp = news && !!link?.awaitsReport && (late || !!change)
    if (link?.drives !== drives || caughtUp) {
      await transaction.insert(cardPullRequest).values({ cardId: current.id, pullRequestId, drives })
        .onConflictDoUpdate({ target: [cardPullRequest.cardId, cardPullRequest.pullRequestId], set: { drives, ...(caughtUp && { awaitsReport: false }) } })
    }
    // Drafts move nothing, and closing only matters to a card that was waiting for this one.
    if (news && drives && (change || late || (!link?.drives && state !== 'closed'))) {
      moves.push({ projectId: repository.projectId, cardId: current.id, state })
    }
    const action = link ? change : 'linked'
    if (action) lines.push({ card: current, action })
  }
  const gone = linked.filter(link => link.origin === 'key' && !wanted.some(({ id }) => id === link.id))
  if (gone.length) {
    await transaction.delete(cardPullRequest)
      .where(and(eq(cardPullRequest.pullRequestId, pullRequestId), inArray(cardPullRequest.cardId, gone.map(({ id }) => id))))
    lines.push(...gone.map(card => ({ card, action: 'unlinked' as const })))
  }

  return { events: lines.map(({ card, action }) => pullRequestEvent(repository, card, action, given)), moves }
}
