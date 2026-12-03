import { relations, sql } from 'drizzle-orm'
import { check, integer, pgTable, text, timestamp, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core'

import {
  CARD_BACKLOG_SECTIONS,
  CARD_STATUSES,
  type CardBacklogSection,
  type CardStatus
} from '../../../shared/constants/card'
import { project } from './project'

export const card = pgTable(
  'card',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => project.id, { onDelete: 'restrict' }),
    number: integer('number').notNull(),
    rank: integer('rank').notNull(),
    title: varchar('title', { length: 200 }).notNull(),
    description: text('description'),
    backlogSection: varchar('backlog_section', { length: 20 })
      .$type<CardBacklogSection>()
      .default('inbox')
      .notNull(),
    status: varchar('status', { length: 20 })
      .$type<CardStatus>()
      .default('todo')
      .notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull()
  },
  table => [
    uniqueIndex('card_project_id_number_unique').on(table.projectId, table.number),
    uniqueIndex('card_project_id_rank_unique').on(table.projectId, table.rank),
    check('card_number_positive', sql`${table.number} > 0`),
    check('card_rank_positive', sql`${table.rank} > 0`),
    check('card_title_not_blank', sql`length(trim(${table.title})) > 0`),
    check(
      'card_backlog_section_valid',
      sql`${table.backlogSection} in (${sql.raw(CARD_BACKLOG_SECTIONS.map(value => `'${value}'`).join(', '))})`
    ),
    check(
      'card_status_valid',
      sql`${table.status} in (${sql.raw(CARD_STATUSES.map(value => `'${value}'`).join(', '))})`
    )
  ]
)

export const cardRelations = relations(card, ({ one }) => ({
  project: one(project, {
    fields: [card.projectId],
    references: [project.id]
  })
}))
