import { getRouterParam } from 'nuxt/server'
import { z } from 'zod'
import { useDatabase } from '#server/database'
import { unlinkPullRequest } from '#server/services/connectors/card-pull-requests'
import { apiError } from '#server/utils/api-error'
import { linkHandler } from '#server/utils/link-handler'

export default linkHandler((event, userId, key) => {
  const id = z.uuid().safeParse(getRouterParam(event, 'pullRequestId'))
  if (!id.success) throw apiError(404, 'Pull request not found')
  return unlinkPullRequest(useDatabase(), userId, key, id.data)
})
