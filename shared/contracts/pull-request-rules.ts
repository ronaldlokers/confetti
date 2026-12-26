import { z } from 'zod'

const status = z.uuid().nullable()

/** The status a card moves to, per thing that happens to its pull requests; null moves nothing. */
export const pullRequestRulesSchema = z.object({
  opened: status.describe('Where a card goes when a pull request that drives it is opened or ready. Null: nothing moves.'),
  merged: status.describe('Where a card goes when its driving pull requests are merged and none is open. Null: nothing moves.')
})

/** Body of PATCH /projects/:id/pull-request-rules; at least one field. */
export const pullRequestRulesInputSchema = z.strictObject({ opened: status.optional(), merged: status.optional() })
  .refine(value => value.opened !== undefined || value.merged !== undefined, 'Nothing to change')

export type PullRequestRules = z.output<typeof pullRequestRulesSchema>
export type PullRequestRulesInput = z.input<typeof pullRequestRulesInputSchema>
