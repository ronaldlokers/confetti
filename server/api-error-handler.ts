import { ArchivedProjectError } from '#server/services/projects/archive-project'
import { apiError, apiErrorBody } from '#server/utils/api-error'

export default defineNitroErrorHandler((error, event) => {
  if (!event.path.startsWith('/api/v1/')) return

  // Any write service refuses an archived project the same way; one place turns that into a 409.
  const archived = error.cause instanceof ArchivedProjectError ? apiError(409, error.cause.message) : undefined
  const statusCode = archived ? 409 : error.statusCode
  const data = archived ? archived.data : error.data

  event.node.res.statusCode = statusCode
  event.node.res.setHeader('content-type', 'application/json; charset=utf-8')
  event.node.res.end(JSON.stringify(apiErrorBody(statusCode, data)))
})
