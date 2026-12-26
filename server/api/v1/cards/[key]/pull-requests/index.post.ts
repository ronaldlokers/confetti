import { readValidatedBody, setResponseStatus } from 'nuxt/server'
import { useDatabase } from '#server/database'
import { linkPullRequest } from '#server/services/connectors/card-pull-requests'
import { linkHandler } from '#server/utils/link-handler'
import { linkPullRequestSchema } from '#shared/contracts/pull-request'

export default linkHandler(async (event, userId, key) => {
  const { url } = await readValidatedBody(event, linkPullRequestSchema)
  const result = await linkPullRequest(useDatabase(), userId, key, url)
  setResponseStatus(event, 201)
  return result
})
