import { z } from 'zod'

const status = z.uuid().nullable()
const from = z.array(z.uuid()).max(100)
const into = z.enum(['default', 'any', 'named'])
const branches = z.array(z.string().trim().min(1).max(255)).max(20)

/** The status a card moves to, per thing that happens to its pull requests; null moves nothing. */
export const pullRequestRulesSchema = z.object({
  opened: status.describe('Where a card goes when a pull request that drives it is opened or ready. Null: nothing moves.'),
  merged: status.describe('Where a card goes when its driving pull requests are merged and none is open. Null: nothing moves.'),
  openedFrom: from.describe('The statuses the opened rule may move a card out of. Empty: any status.'),
  mergedFrom: from.describe('The statuses the merged rule may move a card out of. Empty: any status.'),
  mergedInto: into.describe('Which base branches a merge counts in: each repository’s default branch, any branch, or those in `mergedBranches`.'),
  mergedBranches: branches.describe('Branch names for `named`, where `*` matches any characters. Empty: no merge counts.')
})

/** Body of PATCH /projects/:id/pull-request-rules; at least one field. */
export const pullRequestRulesInputSchema = z.strictObject({ opened: status.optional(), merged: status.optional(), openedFrom: from.optional(), mergedFrom: from.optional(), mergedInto: into.optional(), mergedBranches: branches.optional() })
  .refine(value => Object.values(value).some(field => field !== undefined), 'Nothing to change')

export type PullRequestRules = z.output<typeof pullRequestRulesSchema>
export type PullRequestRulesInput = z.input<typeof pullRequestRulesInputSchema>
