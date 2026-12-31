import { relations, sql } from 'drizzle-orm'
import { check, date, foreignKey, index, integer, pgTable, text, timestamp, unique, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core'
import type { AnyPgColumn } from 'drizzle-orm/pg-core'

import {
  CARD_TYPES,
  type CardPriority,
  type CardType
} from '../../../shared/constants/card'
import { cardType } from './card-type'
import { project } from './project'
import { projectStatus } from './project-status'
import { section } from './section'

export const card = pgTable(
  'card',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => project.id, { onDelete: 'restrict' }),
    type: varchar('type', { length: 20 })
      .$type<CardType>()
      .default('issue')
      .notNull(),
    estimate: integer('estimate'),
    dueDate: date('due_date'),
    priority: varchar('priority', { length: 10 }).$type<NonNullable<CardPriority>>(),
    // The project's card type, of the same level as `type`.
    // Left out on insert, a trigger (card_default_type) takes the project's first type of that level.
    typeId: uuid('type_id').notNull().default(sql`null`),
    parentCardId: uuid('parent_card_id')
      .references((): AnyPgColumn => card.id, { onDelete: 'restrict' }),
    epicId: uuid('epic_id'),
    number: integer('number').notNull(),
    rank: integer('rank').notNull(),
    title: varchar('title', { length: 200 }).notNull(),
    description: text('description'),
    backlogSection: varchar('backlog_section', { length: 36 })
      .default('inbox')
      .notNull(),
    // The card's status within its own project; see project_status for the category the queries work from.
    // Left out on insert, a trigger (card_default_status) puts the card in the project's first to do status.
    statusId: uuid('status_id').notNull().default(sql`null`),
    // Set on an archived issue and its tasks, or an archived epic: hidden from lists, read-only until restored.
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull()
  },
  table => [
    check('card_estimate_check', sql`${table.estimate} IS NULL OR (${table.type} = 'issue' AND ${table.estimate} > 0)`),
    check('card_priority_check', sql`${table.priority} IS NULL OR (${table.type} IN ('issue', 'task') AND ${table.priority} IN ('low', 'medium', 'high', 'urgent'))`),
    foreignKey({
      name: 'card_project_id_type_type_id_fk',
      columns: [table.projectId, table.type, table.typeId],
      foreignColumns: [cardType.projectId, cardType.level, cardType.id]
    }),
    uniqueIndex('card_project_id_number_unique').on(table.projectId, table.number),
    uniqueIndex('card_project_id_rank_unique').on(table.projectId, table.rank),
    unique('card_project_id_id_unique').on(table.projectId, table.id),
    foreignKey({
      name: 'card_project_id_epic_id_fk',
      columns: [table.projectId, table.epicId],
      foreignColumns: [table.projectId, table.id]
    }).onDelete('restrict'),
    foreignKey({
      name: 'card_project_id_backlog_section_fk',
      columns: [table.projectId, table.backlogSection],
      foreignColumns: [section.projectId, section.key]
    }).onDelete('restrict').onUpdate('restrict'),
    index('card_project_id_epic_id_rank_index')
      .on(table.projectId, table.epicId, table.rank)
      .where(sql`${table.epicId} is not null`),
    index('card_parent_id_rank_index').on(table.parentCardId, table.rank),
    check('card_epic_membership_valid', sql`${table.epicId} is null or (${table.type} = 'issue' and ${table.epicId} <> ${table.id})`),
    check('card_number_positive', sql`${table.number} > 0`),
    check('card_rank_positive', sql`${table.rank} > 0`),
    check(
      'card_type_parent_valid',
      sql`(${table.type} = 'task' and ${table.parentCardId} is not null) or (${table.type} <> 'task' and ${table.parentCardId} is null)`
    ),
    check(
      'card_type_valid',
      sql`${table.type} in (${sql.raw(CARD_TYPES.map(value => `'${value}'`).join(', '))})`
    ),
    check('card_title_not_blank', sql`length(trim(${table.title})) > 0`),
    foreignKey({
      name: 'card_project_id_status_id_fk',
      columns: [table.projectId, table.statusId],
      foreignColumns: [projectStatus.projectId, projectStatus.id]
    }).onDelete('restrict').onUpdate('restrict')
  ]
)

export const cardRelations = relations(card, ({ one }) => ({
  project: one(project, {
    fields: [card.projectId],
    references: [project.id]
  }),
  parent: one(card, {
    fields: [card.parentCardId],
    references: [card.id],
    relationName: 'card_parent'
  })
}))
