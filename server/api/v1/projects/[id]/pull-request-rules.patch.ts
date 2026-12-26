import { defineEventHandler, getRouterParam, readValidatedBody } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { updatePullRequestRules } from '#server/services/connectors/card-moves'
import { StatusRuleError } from '#server/services/projects/statuses'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'
import { projectResponseSchema } from '#shared/contracts/project'
import { pullRequestRulesInputSchema, pullRequestRulesSchema } from '#shared/contracts/pull-request-rules'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const projectId = projectResponseSchema.shape.id.safeParse(getRouterParam(event, 'id'))
  if (!projectId.success) throw apiError(404, 'Project not found')

  const input = await readValidatedBody(event, pullRequestRulesInputSchema)
  let rules
  try {
    rules = await updatePullRequestRules(useDatabase(), user.id, projectId.data, input)
  } catch (error) {
    if (error instanceof StatusRuleError) throw apiError(422, error.message)
    throw error
  }
  if (!rules) throw apiError(404, 'Project not found')

  return pullRequestRulesSchema.parse(rules)
})
