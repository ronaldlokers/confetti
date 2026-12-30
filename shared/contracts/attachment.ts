import { z } from 'zod'

export const ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024
export const ATTACHMENT_NAME_MAX_LENGTH = 255

// Control characters and path separators have no place in a file name; the direction overrides only disguise it.
export const attachmentNameSchema = z.string()
  .transform(name => name.replace(/[\p{Cc}\u202A-\u202E\u2066-\u2069/\\]/gu, '').trim())
  .pipe(z.string().min(1).max(ATTACHMENT_NAME_MAX_LENGTH))

export const uploadAttachmentQuerySchema = z.object({ name: attachmentNameSchema })

export const attachmentSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  size: z.int().nonnegative(),
  createdAt: z.iso.datetime(),
  uploadedBy: z.object({ id: z.string().min(1), name: z.string() })
})

export const attachmentListResponseSchema = z.array(attachmentSchema)

export type Attachment = z.infer<typeof attachmentSchema>
