import { defineEventHandler, getRouterParam } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { getPullRequestRules } from '#server/services/connectors/card-moves'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'
import { projectResponseSchema } from '#shared/contracts/project'
import { pullRequestRulesSchema } from '#shared/contracts/pull-request-rules'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const projectId = projectResponseSchema.shape.id.safeParse(getRouterParam(event, 'id'))
  const rules = projectId.success ? await getPullRequestRules(useDatabase(), user.id, projectId.data) : undefined
  if (!rules) throw apiError(404, 'Project not found')
  return pullRequestRulesSchema.parse(rules)
})
