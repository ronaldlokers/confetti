import { useDatabase } from '#server/database'
import { listAttachments } from '#server/services/cards/card-attachments'
import { attachmentHandler } from '#server/utils/attachment-handler'

export default attachmentHandler((_event, userId, key) => listAttachments(useDatabase(), userId, key))
