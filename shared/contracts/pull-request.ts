import { z } from 'zod'

import { PULL_REQUEST_CHECKS, PULL_REQUEST_REVIEWS, PULL_REQUEST_STATES } from './connectors'

export const cardPullRequestSchema = z.object({
  id: z.uuid(),
  repository: z.string(),
  number: z.int().positive(),
  title: z.string(),
  url: z.url({ protocol: /^https$/ }),
  state: z.enum(PULL_REQUEST_STATES).describe('As the service last reported it.'),
  checks: z.enum(PULL_REQUEST_CHECKS).describe('Of the latest commit.'),
  review: z.enum(PULL_REQUEST_REVIEWS),
  disconnected: z.boolean().describe('Whether its repository is no longer connected to the project, so nothing here is updated any more.')
})
export type CardPullRequest = z.infer<typeof cardPullRequestSchema>

export const cardPullRequestListResponseSchema = z.object({
  items: z.array(cardPullRequestSchema),
  linkExample: z.string().nullable().describe('What the address of a pull request looks like. Null while the project has no connected repository, so nothing can be linked.')
})
export type CardPullRequestList = z.infer<typeof cardPullRequestListResponseSchema>

export const linkPullRequestSchema = z.strictObject({
  url: z.string().trim().min(1).max(2000).describe('The address of a pull request in a repository that is connected to the project.')
})
/** What linking or unlinking answers. */
export const cardPullRequestChangeResponseSchema = cardPullRequestSchema.pick({ id: true })
