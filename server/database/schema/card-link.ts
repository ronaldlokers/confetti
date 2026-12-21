import { sql } from 'drizzle-orm'
import { check, foreignKey, index, pgTable, unique, uuid, text } from 'drizzle-orm/pg-core'
import { card } from './card'

export const cardLink = pgTable('card_link', {
  id: uuid('id').primaryKey().defaultRandom(),
  projectId: uuid('project_id').notNull(),
  source: uuid('source').notNull(),
  target: uuid('target').notNull(),
  kind: text('kind').notNull().$type<'blocks' | 'duplicates' | 'relates_to'>()
}, link => [
  ...[link.source, link.target].map(endpoint => foreignKey({
    columns: [link.projectId, endpoint], foreignColumns: [card.projectId, card.id]
  }).onDelete('cascade')),
  check('link_distinct', sql`${link.source} <> ${link.target}`),
  check('link_kind', sql`${link.kind} in ('blocks','duplicates','relates_to')`),
  check('link_symmetric_order', sql`${link.kind} <> 'relates_to' or ${link.source} < ${link.target}`),
  unique().on(link.source, link.target, link.kind),
  index('link_target_idx').on(link.target, link.kind)
])
