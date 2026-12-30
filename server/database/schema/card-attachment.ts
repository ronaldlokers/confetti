import { customType, index, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { user } from './auth'
import { card } from './card'

const bytea = customType<{ data: Buffer }>({ dataType: () => 'bytea' })

export const cardAttachment = pgTable('card_attachment', {
  id: uuid('id').primaryKey().defaultRandom(),
  cardId: uuid('card_id').notNull().references(() => card.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  size: integer('size').notNull(),
  uploadedBy: text('uploaded_by').notNull().references(() => user.id, { onDelete: 'restrict' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
}, attachment => [
  index('card_attachment_card_idx').on(attachment.cardId, attachment.createdAt)
])

// Apart from the list, so reading it never touches the bytes.
export const cardAttachmentContent = pgTable('card_attachment_content', {
  attachmentId: uuid('attachment_id').primaryKey().references(() => cardAttachment.id, { onDelete: 'cascade' }),
  content: bytea('content').notNull()
})
