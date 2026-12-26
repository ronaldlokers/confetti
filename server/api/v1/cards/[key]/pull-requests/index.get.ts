import { useDatabase } from '#server/database'
import { listCardPullRequests } from '#server/services/connectors/card-pull-requests'
import { linkHandler } from '#server/utils/link-handler'

export default linkHandler((_event, userId, key) => listCardPullRequests(useDatabase(), userId, key))
