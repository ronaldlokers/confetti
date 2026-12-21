import { useDatabase } from '#server/database'
import { listLinks } from '#server/services/cards/card-links'
import { linkHandler } from '#server/utils/link-handler'

export default linkHandler((_event, userId, key, scope) => listLinks(useDatabase(), userId, key, scope))
