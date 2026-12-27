import { and, asc, desc, eq, isNull, ne } from 'drizzle-orm'

import { connectors } from '#connectors'
import type { Database } from '#server/database'
import { card } from '#server/database/schema/card'
import { connectedRepository } from '#server/database/schema/connected-repository'
import { domainEvent } from '#server/database/schema/domain-event'
import { cardPullRequest, pullRequest } from '#server/database/schema/pull-request'
import { LinkError } from '#server/services/cards/card-links'
import { ask, ConnectorError } from '#server/services/connectors/connectors'
import { applyBotRules, pullRequestEvent, saveEventsOfBot, saveInProject } from '#server/services/connectors/pull-requests'
import { connectorRepositories } from '#server/services/connectors/repositories'
import { readSecrets } from '#server/services/connectors/secrets'
import { assertProjectNotArchived } from '#server/services/projects/archive-project'
import { requireProjectRole } from '#server/services/projects/project-access'
import type { ProjectMemberRole } from '#shared/constants/project'
import { connectorLinkResultSchema } from '#shared/contracts/connectors'
import type { CardPullRequestList } from '#shared/contracts/pull-request'

type Query = Pick<Database, 'select'>

const PROBLEMS = {
  not_connected: 'That repository isn’t connected to this project.',
  not_found: 'That pull request doesn’t exist.'
}

async function findCard(database: Query, actorId: string, key: string, minimum: ProjectMemberRole) {
  const [prefix, number] = key.split('-')
  const project = await requireProjectRole(database, actorId, { prefix: prefix! }, minimum)
  const [found] = project
    ? await database.select({ id: card.id, number: card.number, archivedAt: card.archivedAt }).from(card)
        .where(and(eq(card.projectId, project.id), eq(card.number, Number(number))))
    : []
  if (!project || !found) throw new LinkError(404, 'Card not found')
  return { ...found, projectId: project.id, prefix: project.prefix }
}

/** The card as it is once nobody else changes the project: in a transaction, that lasts until its end. */
async function findChangeableCard(database: Pick<Database, 'select' | 'execute'>, actorId: string, key: string) {
  const { projectId } = await findCard(database, actorId, key, 'member')
  // Takes the project's lock.
  await assertProjectNotArchived(database, projectId)
  const current = await findCard(database, actorId, key, 'member')
  if (current.archivedAt) throw new LinkError(409, 'Card is archived')
  return current
}

/** What Confetti knows of the pull requests of a card. Never asks the service. */
export async function listCardPullRequests(database: Query, actorId: string, key: string): Promise<CardPullRequestList> {
  const { id, projectId } = await findCard(database, actorId, key, 'viewer')
  const rows = await database.select({
    id: pullRequest.id, repository: connectedRepository.name, number: pullRequest.number, title: pullRequest.title, url: pullRequest.url,
    state: pullRequest.state, checks: pullRequest.checks, review: pullRequest.review, disconnectedAt: connectedRepository.disconnectedAt
  }).from(cardPullRequest)
    .innerJoin(pullRequest, eq(pullRequest.id, cardPullRequest.pullRequestId))
    .innerJoin(connectedRepository, eq(connectedRepository.id, pullRequest.repositoryId))
    .where(and(eq(cardPullRequest.cardId, id), ne(cardPullRequest.origin, 'removed')))
    .orderBy(asc(connectedRepository.name), desc(pullRequest.number), asc(pullRequest.id))
  const [connected] = await database.select({ connectorId: connectedRepository.connectorId }).from(connectedRepository)
    .where(and(eq(connectedRepository.projectId, projectId), isNull(connectedRepository.disconnectedAt)))
    .orderBy(asc(connectedRepository.connectedAt)).limit(1)
  return {
    items: rows.map(({ disconnectedAt, ...row }) => ({ ...row, disconnected: !!disconnectedAt })),
    linkExample: connectors.find(connector => connector.id === connected?.connectorId)?.pullRequestExample ?? null
  }
}

/** Asks each connector whether the address is one of its pull requests, and fetches it. */
async function readAddress(database: Query, projectId: string, url: string) {
  for (const connector of connectors.filter(({ scopes }) => scopes.includes('project'))) {
    const repositories = await connectorRepositories(database, connector.id, projectId)
    const secrets = await readSecrets(database, connector.id)
    const { pullRequest, problem } = await ask(connector, connectorLinkResultSchema, () => connector.pullRequest({ url, repositories, secrets })).catch((error) => {
      if (error instanceof ConnectorError) throw new LinkError(422, `${connector.name} didn’t answer. Try again later.`)
      throw error
    })
    if (problem) throw new LinkError(422, PROBLEMS[problem])
    if (pullRequest) return { connector, given: pullRequest }
  }
  throw new LinkError(422, 'That is not a link to a pull request.')
}

export async function linkPullRequest(database: Pick<Database, 'select' | 'execute' | 'transaction'>, actorId: string, key: string, url: string) {
  const { projectId: askedFor } = await findChangeableCard(database, actorId, key)
  // Outside the transaction: the service may be slow, and everyone else in the project would wait for it.
  const { connector, given } = await readAddress(database, askedFor, url)

  return database.transaction(async (transaction) => {
    const { id: cardId, number, projectId, prefix } = await findChangeableCard(transaction, actorId, key)
    const [repository] = await transaction.select({ id: connectedRepository.id, name: connectedRepository.name }).from(connectedRepository).where(and(
      eq(connectedRepository.projectId, projectId),
      eq(connectedRepository.connectorId, connector.id),
      eq(connectedRepository.externalId, given.repositoryId),
      isNull(connectedRepository.disconnectedAt)
    ))
    if (!repository) throw new LinkError(422, PROBLEMS.not_connected)

    // One that is there already is updated below, which also tells the other cards what changed.
    await transaction.insert(pullRequest).values({
      repositoryId: repository.id, externalId: given.id, number: given.number, url: given.url, title: given.title,
      branch: given.branch, base: given.base, defaultBranch: given.defaultBranch, state: given.state, updatedAt: new Date(given.updatedAt)
    }).onConflictDoNothing()
    const [known] = await transaction.select({ id: pullRequest.id }).from(pullRequest)
      .where(and(eq(pullRequest.repositoryId, repository.id), eq(pullRequest.externalId, given.id)))
    const pullRequestId = known!.id

    const values = { origin: 'hand', drives: !given.fork } as const
    const [linked] = await transaction.insert(cardPullRequest).values({ cardId, pullRequestId, ...values }).onConflictDoUpdate({
      target: [cardPullRequest.cardId, cardPullRequest.pullRequestId], set: values, setWhere: eq(cardPullRequest.origin, 'removed')
    }).returning({ cardId: cardPullRequest.cardId })
    if (!linked) throw new LinkError(409, 'That pull request is already linked.')

    const project = { ...repository, projectId, prefix }
    await transaction.insert(domainEvent).values({ ...pullRequestEvent(project, { id: cardId, number }, 'linked', given), actorId })
    // This card only knows the pull request as it is now, and a link made by hand does not move it.
    const saved = await saveInProject(transaction, project, given)
    await saveEventsOfBot(transaction, connector, saved.events.filter(({ aggregateId }) => aggregateId !== cardId))
    await applyBotRules(transaction, connector, saved.moves.filter(move => move.cardId !== cardId))
    await transaction.update(cardPullRequest).set({ awaitsReport: true })
      .where(and(eq(cardPullRequest.cardId, cardId), eq(cardPullRequest.pullRequestId, pullRequestId)))
    return { id: pullRequestId }
  })
}

/** Also for a repository that is no longer connected. */
export async function unlinkPullRequest(database: Pick<Database, 'transaction'>, actorId: string, key: string, id: string) {
  return database.transaction(async (transaction) => {
    const current = await findChangeableCard(transaction, actorId, key)
    const link = and(eq(cardPullRequest.cardId, current.id), eq(cardPullRequest.pullRequestId, id), ne(cardPullRequest.origin, 'removed'))
    const removed = await transaction.update(cardPullRequest).set({ origin: 'removed' }).where(link).returning({ id: cardPullRequest.pullRequestId })
    if (!removed.length) throw new LinkError(404, 'Pull request not found')
    const [gone] = await transaction.select({ repository: connectedRepository.name, number: pullRequest.number, title: pullRequest.title, url: pullRequest.url })
      .from(pullRequest).innerJoin(connectedRepository, eq(connectedRepository.id, pullRequest.repositoryId)).where(eq(pullRequest.id, id))
    await transaction.insert(domainEvent).values({ ...pullRequestEvent({ ...current, name: gone!.repository }, current, 'unlinked', gone!), actorId })
    return { id }
  })
}
