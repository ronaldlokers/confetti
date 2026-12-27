import { z } from 'zod'

import type { ConnectorPullRequest, ConnectorWebhookResult } from '#shared/contracts/connectors'

// Only what Confetti uses; GitHub sends much more.
const id = z.number().int().transform(String)
const repositoriesSchema = z.array(z.object({ id })).default([])

/** A pull request, the same in an event and from the API. */
export const pullSchema = z.object({
  id,
  number: z.number(),
  html_url: z.string(),
  title: z.string(),
  body: z.string().nullable(),
  state: z.enum(['open', 'closed']),
  draft: z.boolean().default(false),
  merged_at: z.string().nullable(),
  updated_at: z.string(),
  base: z.object({ ref: z.string(), repo: z.object({ id, full_name: z.string(), default_branch: z.string() }) }),
  // The repository is null once the fork is deleted.
  head: z.object({ ref: z.string(), sha: z.string(), repo: z.object({ id }).nullable() })
})

type Changes = Pick<ConnectorWebhookResult, 'pullRequest' | 'disconnect' | 'refresh'>

export const pullRequestOf = (pull: z.infer<typeof pullSchema>): ConnectorPullRequest => ({
  repositoryId: pull.base.repo.id,
  id: pull.id,
  number: pull.number,
  url: pull.html_url,
  title: pull.title,
  description: pull.body ?? '',
  branch: pull.head.ref,
  base: pull.base.ref,
  defaultBranch: pull.base.repo.default_branch,
  head: pull.head.sha,
  state: pull.merged_at ? 'merged' : pull.state === 'closed' ? 'closed' : pull.draft ? 'draft' : 'open',
  fork: pull.head.repo?.id !== pull.base.repo.id,
  ...pull.merged_at && { mergedAt: pull.merged_at },
  updatedAt: pull.updated_at
})

const repository = z.object({ id, full_name: z.string() })
const commit = z.object({ repository, sha: z.string() })

/** What an event of GitHub means for Confetti. The signature has been checked. */
export function readEvent(event: string | undefined, body: string): Changes {
  // Results are never taken from an event: it names what to read again, as `owner/name#number` or `owner/name@commit`.
  if (event === 'pull_request' || event === 'pull_request_review') {
    const { repository: { id: repositoryId, full_name: name }, pull_request: pull } = z.object({ repository, pull_request: pullSchema }).parse(JSON.parse(body))
    return { pullRequest: pullRequestOf(pull), refresh: { repositoryId, targets: [`${name}#${pull.number}`] } }
  }
  if (event === 'check_run') {
    const { repository: { id: repositoryId, full_name: name }, check_run: run } = z.object({ repository, check_run: z.object({ head_sha: z.string() }) }).parse(JSON.parse(body))
    return { refresh: { repositoryId, targets: [`${name}@${run.head_sha}`] } }
  }
  if (event === 'status') {
    const { repository: { id: repositoryId, full_name: name }, sha } = commit.parse(JSON.parse(body))
    return { refresh: { repositoryId, targets: [`${name}@${sha}`] } }
  }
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
