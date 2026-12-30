import { useDatabase } from '#server/database'
import { deleteAttachment } from '#server/services/cards/card-attachments'
import { attachmentHandler, attachmentId } from '#server/utils/attachment-handler'

export default attachmentHandler(async (event, userId, key) => {
  await deleteAttachment(useDatabase(), userId, key, attachmentId(event))
  event.res.status = 204
  return null
})
