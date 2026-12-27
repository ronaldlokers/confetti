import { sql } from 'drizzle-orm'
import { boolean, check, index, integer, pgTable, primaryKey, text, timestamp, unique, uuid, varchar } from 'drizzle-orm/pg-core'

import type { PullRequestChecks, PullRequestReview, PullRequestState } from '../../../shared/contracts/connectors'
import { card } from './card'
import { connectedRepository } from './connected-repository'

/**
 * A pull request of a connected repository, as its connector last reported it. Kept per project, and also when no card
 * is linked, so an older message that arrives late is recognized.
 */
export const pullRequest = pgTable('pull_request', {
  id: uuid('id').defaultRandom().primaryKey(),
  repositoryId: uuid('repository_id').notNull().references(() => connectedRepository.id, { onDelete: 'cascade' }),
  /** The id at the service itself. */
  externalId: varchar('external_id', { length: 100 }).notNull(),
  number: integer('number').notNull(),
  url: text('url').notNull(),
  title: text('title').notNull(),
  branch: text('branch').notNull(),
  /** The branch it merges into, and the default one of its repository. Empty for one saved before Confetti kept them. */
  base: text('base').notNull().default(''),
  defaultBranch: text('default_branch').notNull().default(''),
  state: text('state').notNull().$type<PullRequestState>(),
  /** The latest commit. Empty for one saved before Confetti kept it. */
  head: text('head').notNull().default(''),
  checks: text('checks').notNull().default('none').$type<PullRequestChecks>(),
  review: text('review').notNull().default('none').$type<PullRequestReview>(),
  /** When the service last changed it. */
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull()
}, table => [
  unique('pull_request_unique').on(table.repositoryId, table.externalId),
  check('pull_request_state', sql`${table.state} in ('draft','open','merged','closed')`),
  check('pull_request_checks', sql`${table.checks} in ('none','passing','failing','running')`),
  check('pull_request_review', sql`${table.review} in ('none','approved','changes_requested')`)
])

export const cardPullRequest = pgTable('card_pull_request', {
  cardId: uuid('card_id').notNull().references(() => card.id, { onDelete: 'cascade' }),
  pullRequestId: uuid('pull_request_id').notNull().references(() => pullRequest.id, { onDelete: 'cascade' }),
  /** Whether the pull request may move the card. One that only mentions the card, or comes from a fork, may not. */
  drives: boolean('drives').notNull(),
  /** `key`: comes and goes with the card key in the pull request. `hand`: a person added it, so it stays. `removed`: a person removed it, so a key does not bring it back. */
  origin: text('origin').notNull().default('key').$type<'key' | 'hand' | 'removed'>(),
  /** Pasted by hand, which moves nothing: the next report that names the card moves it, as a change does. */
  awaitsReport: boolean('awaits_report').notNull().default(false)
}, table => [
  primaryKey({ columns: [table.cardId, table.pullRequestId] }),
  index('card_pull_request_pull_request_idx').on(table.pullRequestId),
  check('card_pull_request_origin', sql`${table.origin} in ('key','hand','removed')`)
])
