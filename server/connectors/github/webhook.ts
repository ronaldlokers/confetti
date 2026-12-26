import { z } from 'zod'

import type { ConnectorWebhookResult } from '#shared/contracts/connectors'

// Only what Confetti uses; GitHub sends much more.
const id = z.number().int().transform(String)
const repositoriesSchema = z.array(z.object({ id })).default([])

const pullRequestEventSchema = z.object({
  repository: z.object({ id }),
  pull_request: z.object({
    id,
    number: z.number(),
    html_url: z.string(),
    title: z.string(),
    body: z.string().nullable(),
    state: z.enum(['open', 'closed']),
    draft: z.boolean().default(false),
    merged_at: z.string().nullable(),
    updated_at: z.string(),
    // The repository is null once the fork is deleted.
    head: z.object({ ref: z.string(), repo: z.object({ id }).nullable() })
  })
})

type Changes = Pick<ConnectorWebhookResult, 'pullRequest' | 'disconnect'>

function pullRequestOf(body: string): Changes {
  const { repository, pull_request: pull } = pullRequestEventSchema.parse(JSON.parse(body))
  return { pullRequest: {
    repositoryId: repository.id,
    id: pull.id,
    number: pull.number,
    url: pull.html_url,
    title: pull.title,
    description: pull.body ?? '',
    branch: pull.head.ref,
    state: pull.merged_at ? 'merged' : pull.state === 'closed' ? 'closed' : pull.draft ? 'draft' : 'open',
    fork: pull.head.repo?.id !== repository.id,
    updatedAt: pull.updated_at
  } }
}

/** What an event of GitHub means for Confetti. The signature has been checked. */
export function readEvent(event: string | undefined, body: string): Changes {
  if (event === 'pull_request') return pullRequestOf(body)
  // The app was removed from an account, or an account took repositories away from it.
  if (event === 'installation') {
    const { action, repositories } = z.object({ action: z.string(), repositories: repositoriesSchema }).parse(JSON.parse(body))
    return action === 'deleted' ? { disconnect: repositories.map(({ id }) => id) } : {}
  }
  if (event === 'installation_repositories') {
    const { repositories_removed: removed } = z.object({ repositories_removed: repositoriesSchema }).parse(JSON.parse(body))
    return { disconnect: removed.map(({ id }) => id) }
  }
  return {}
}
