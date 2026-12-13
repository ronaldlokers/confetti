import { apiErrorBody } from '#server/utils/api-error'

export default defineNitroErrorHandler((error, event) => {
  if (!event.path.startsWith('/api/v1/')) return

  event.node.res.statusCode = error.statusCode
  event.node.res.setHeader('content-type', 'application/json; charset=utf-8')
  event.node.res.end(JSON.stringify(apiErrorBody(error.statusCode, error.data)))
})
