import { useDatabase } from '#server/database'
import { readAttachment } from '#server/services/cards/card-attachments'
import { attachmentHandler, attachmentId } from '#server/utils/attachment-handler'

const encode = (name: string) => encodeURIComponent(name).replace(/['()*]/g, character => `%${character.charCodeAt(0).toString(16)}`)

export default attachmentHandler(async (event, userId, key) => {
  const { name, content } = await readAttachment(useDatabase(), userId, key, attachmentId(event))
  // Always a download, never something the browser runs on this origin.
  event.res.headers.set('Content-Type', 'application/octet-stream')
  event.res.headers.set('Content-Disposition', `attachment; filename*=UTF-8''${encode(name)}`)
  event.res.headers.set('X-Content-Type-Options', 'nosniff')
  event.res.headers.set('Cache-Control', 'private, no-store')
  return content
})
