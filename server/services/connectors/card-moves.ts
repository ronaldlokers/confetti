import { and, eq, isNull, ne } from 'drizzle-orm'

import type { Database } from '#server/database'
import { connectedRepository } from '#server/database/schema/connected-repository'
import { projectStatus } from '#server/database/schema/project-status'
import { cardPullRequest, pullRequest } from '#server/database/schema/pull-request'
import { pullRequestRule } from '#server/database/schema/pull-request-rule'
import { moveCardByRule } from '#server/services/cards/move-card-by-rule'
import { assertProjectNotArchived } from '#server/services/projects/archive-project'
import { requireProjectRole } from '#server/services/projects/project-access'
import { StatusRuleError } from '#server/services/projects/statuses'
import { pullRequestRulesInputSchema, type PullRequestRules, type PullRequestRulesInput } from '#shared/contracts/pull-request-rules'
import type { PullRequestState } from '#shared/contracts/connectors'

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0]

/** A card whose driving pull request changed, or that just got one, and the state that pull request is in. */
export interface CardMove { projectId: string, cardId: string, state: PullRequestState }

async function rulesOf(database: Pick<Database, 'select'>, projectId: string): Promise<PullRequestRules> {
  const rows = await database.select().from(pullRequestRule).where(eq(pullRequestRule.projectId, projectId))
  const of = (event: 'opened' | 'merged') => rows.find(row => row.event === event)?.statusId ?? null
  return { opened: of('opened'), merged: of('merged') }
}

/** For every member. Undefined for someone outside the project. */
export async function getPullRequestRules(database: Pick<Database, 'select'>, actorId: string, projectId: string) {
  if (!await requireProjectRole(database, actorId, { id: projectId }, 'viewer')) return undefined
  return rulesOf(database, projectId)
}

/** For Owners; a field that is left out stays. Undefined when the project is not the owner's. */
export async function updatePullRequestRules(database: Pick<Database, 'transaction'>, actorId: string, projectId: string, input: PullRequestRulesInput) {
  const values = pullRequestRulesInputSchema.parse(input)
  return database.transaction(async (transaction) => {
    if (!await requireProjectRole(transaction, actorId, { id: projectId }, 'owner', true)) return undefined
    await assertProjectNotArchived(transaction, projectId)
    for (const event of ['opened', 'merged'] as const) {
      const statusId = values[event]
      if (statusId === undefined) continue
      if (statusId === null) {
        await transaction.delete(pullRequestRule).where(and(eq(pullRequestRule.projectId, projectId), eq(pullRequestRule.event, event)))
        continue
      }
      // The lock keeps the status from being deleted before the rule points at it.
      const [status] = await transaction.select({ id: projectStatus.id }).from(projectStatus)
        .where(and(eq(projectStatus.projectId, projectId), eq(projectStatus.id, statusId))).for('key share')
      if (!status) throw new StatusRuleError('Choose a status of this project.')
      await transaction.insert(pullRequestRule).values({ projectId, event, statusId })
        .onConflictDoUpdate({ target: [pullRequestRule.projectId, pullRequestRule.event], set: { statusId } })
    }
    return rulesOf(transaction, projectId)
  })
}

/** Merged counts once nothing that drives the card is open any more, drafts included, and something is merged. */
async function allMerged(transaction: Transaction, cardId: string) {
  const states = await transaction.select({ state: pullRequest.state }).from(cardPullRequest)
    .innerJoin(pullRequest, eq(pullRequest.id, cardPullRequest.pullRequestId))
    .innerJoin(connectedRepository, eq(connectedRepository.id, pullRequest.repositoryId))
    .where(and(
      eq(cardPullRequest.cardId, cardId),
      eq(cardPullRequest.drives, true),
      ne(cardPullRequest.origin, 'removed'),
      // Nothing more is heard about a disconnected one, so it cannot hold a card back.
      isNull(connectedRepository.disconnectedAt)
    ))
  return states.some(({ state }) => state === 'merged') && !states.some(({ state }) => state === 'open' || state === 'draft')
}

/** Expects the projects' locks, and every pull request of the delivery saved. */
export async function applyRules(transaction: Transaction, actorId: string, moves: CardMove[]) {
  for (const { projectId, cardId, state } of moves) {
    const event = state === 'open' ? 'opened' : await allMerged(transaction, cardId) ? 'merged' : undefined
    const statusId = event && (await rulesOf(transaction, projectId))[event]
    if (statusId) await moveCardByRule(transaction, actorId, cardId, statusId, event === 'opened')
  }
}
