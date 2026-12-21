import { sql } from 'drizzle-orm'
import { check, index, pgTable, unique, uuid, text } from 'drizzle-orm/pg-core'
import { card } from './card'

// The two ends may sit in different projects of the same owner.
export const cardLink = pgTable('card_link', {
  id: uuid('id').primaryKey().defaultRandom(),
  source: uuid('source').notNull().references(() => card.id, { onDelete: 'cascade' }),
  target: uuid('target').notNull().references(() => card.id, { onDelete: 'cascade' }),
  kind: text('kind').notNull().$type<'blocks' | 'duplicates' | 'relates_to'>()
}, link => [
  check('link_distinct', sql`${link.source} <> ${link.target}`),
  check('link_kind', sql`${link.kind} in ('blocks','duplicates','relates_to')`),
  check('link_symmetric_order', sql`${link.kind} <> 'relates_to' or ${link.source} < ${link.target}`),
  unique().on(link.source, link.target, link.kind),
  index('link_target_idx').on(link.target, link.kind)
])
