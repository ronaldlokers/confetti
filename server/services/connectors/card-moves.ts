import { and, asc, eq, isNull, ne } from 'drizzle-orm'

import type { Database } from '#server/database'
import { connectedRepository } from '#server/database/schema/connected-repository'
import { projectStatus } from '#server/database/schema/project-status'
import { cardPullRequest, pullRequest } from '#server/database/schema/pull-request'
import { pullRequestRule, pullRequestRuleFrom } from '#server/database/schema/pull-request-rule'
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
  const from = await database.select({ event: pullRequestRuleFrom.event, statusId: pullRequestRuleFrom.statusId }).from(pullRequestRuleFrom)
    .innerJoin(projectStatus, eq(projectStatus.id, pullRequestRuleFrom.statusId))
    .where(eq(pullRequestRuleFrom.projectId, projectId)).orderBy(asc(projectStatus.position))
  const fromOf = (event: 'opened' | 'merged') => from.filter(row => row.event === event).map(row => row.statusId)
  return { opened: of('opened'), merged: of('merged'), openedFrom: fromOf('opened'), mergedFrom: fromOf('merged') }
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
    // The lock keeps a status from being deleted before a rule points at it.
    const assertOwnStatus = async (statusId: string) => {
      const [status] = await transaction.select({ id: projectStatus.id }).from(projectStatus)
        .where(and(eq(projectStatus.projectId, projectId), eq(projectStatus.id, statusId))).for('key share')
      if (!status) throw new StatusRuleError('Choose a status of this project.')
    }
    for (const event of ['opened', 'merged'] as const) {
      const statusId = values[event]
      if (statusId === null) {
        await transaction.delete(pullRequestRule).where(and(eq(pullRequestRule.projectId, projectId), eq(pullRequestRule.event, event)))
      } else if (statusId !== undefined) {
        await assertOwnStatus(statusId)
        await transaction.insert(pullRequestRule).values({ projectId, event, statusId })
          .onConflictDoUpdate({ target: [pullRequestRule.projectId, pullRequestRule.event], set: { statusId } })
      }

      const from = values[`${event}From`]
      if (from === undefined) continue
      if (from.length && !(await rulesOf(transaction, projectId))[event]) throw new StatusRuleError('Choose where the card moves to first.')
      await transaction.delete(pullRequestRuleFrom).where(and(eq(pullRequestRuleFrom.projectId, projectId), eq(pullRequestRuleFrom.event, event)))
      for (const fromId of new Set(from)) {
        await assertOwnStatus(fromId)
        await transaction.insert(pullRequestRuleFrom).values({ projectId, event, statusId: fromId })
      }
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
    if (!event) continue
    const rules = await rulesOf(transaction, projectId)
    const statusId = rules[event]
    if (statusId) await moveCardByRule(transaction, actorId, cardId, statusId, { from: rules[`${event}From`], onlyUnfinished: event === 'opened' })
  }
}

/**
 * Before a status is deleted: the status that takes its cards also takes its place in the "from" lists.
 * Without one, a rule that would be left with an empty list, meaning any status, goes to "Do nothing" instead.
 */
export async function replaceFromStatus(transaction: Transaction, projectId: string, statusId: string, replacementId?: string) {
  const listed = await transaction.select({ event: pullRequestRuleFrom.event }).from(pullRequestRuleFrom)
    .where(and(eq(pullRequestRuleFrom.projectId, projectId), eq(pullRequestRuleFrom.statusId, statusId)))
  for (const { event } of listed) {
    if (replacementId) {
      await transaction.insert(pullRequestRuleFrom).values({ projectId, event, statusId: replacementId }).onConflictDoNothing()
    } else if ((await rulesOf(transaction, projectId))[`${event}From`].length === 1) {
      await transaction.delete(pullRequestRule).where(and(eq(pullRequestRule.projectId, projectId), eq(pullRequestRule.event, event)))
    }
  }
}
