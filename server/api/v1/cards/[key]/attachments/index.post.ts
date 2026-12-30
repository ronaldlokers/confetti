import { getQuery, type RequestEvent } from 'nuxt/server'
import { useDatabase } from '#server/database'
import { addAttachment, assertCanAttach } from '#server/services/cards/card-attachments'
import { apiError } from '#server/utils/api-error'
import { attachmentHandler } from '#server/utils/attachment-handler'
import { ATTACHMENT_MAX_BYTES, uploadAttachmentQuerySchema } from '#shared/contracts/attachment'

// Counted while reading: Content-Length may be missing or wrong.
async function readFile(event: RequestEvent) {
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of event.req.body ?? []) {
    size += chunk.length
    if (size > ATTACHMENT_MAX_BYTES) throw apiError(413, 'A file can be up to 10 MB')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

export default attachmentHandler(async (event, userId, key) => {
  await assertCanAttach(useDatabase(), userId, key)
  // Only this type: a form on another site cannot send it with the reader's session.
  if (event.req.headers.get('content-type') !== 'application/octet-stream') throw apiError(400, 'Send the file as application/octet-stream')
  const query = uploadAttachmentQuerySchema.safeParse(getQuery(event))
  if (!query.success) throw apiError(400, 'Give `name`: a file name of at most 255 characters')
  const added = await addAttachment(useDatabase(), userId, key, query.data.name, await readFile(event))
  event.res.status = 201
  return added
})
