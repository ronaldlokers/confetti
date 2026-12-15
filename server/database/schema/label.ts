import { relations, sql } from 'drizzle-orm'
import { check, foreignKey, index, pgTable, primaryKey, timestamp, unique, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core'

import { DEFAULT_LABEL_COLOR, LABEL_COLORS, LABEL_NAME_MAX_LENGTH, type LabelColor } from '../../../shared/constants/project'
import { card } from './card'
import { project } from './project'

/** A project's reusable label. Archived (archived_at set) instead of deleted, so cards keep the labels they had. */
export const label = pgTable(
  'label',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => project.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: LABEL_NAME_MAX_LENGTH }).notNull(),
    color: varchar('color', { length: 20 })
      .$type<LabelColor>()
      .default(DEFAULT_LABEL_COLOR)
      .notNull(),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull()
  },
  table => [
    uniqueIndex('label_project_id_name_unique').on(table.projectId, sql`lower(${table.name})`),
    unique('label_project_id_id_unique').on(table.projectId, table.id),
    check('label_name_not_blank', sql`length(trim(${table.name})) > 0`),
    check('label_color_valid', sql`${table.color} in (${sql.raw(LABEL_COLORS.map(color => `'${color}'`).join(', '))})`)
  ]
)

/**
 * A label on a card. project_id ties both foreign keys to one project, so a card never gets another project's label.
 * Deleting a card drops its labels; a label in use cannot be deleted. Archived labels stay attached;
 * the services refuse to assign them to more cards.
 */
export const cardLabel = pgTable(
  'card_label',
  {
    projectId: uuid('project_id').notNull(),
    cardId: uuid('card_id').notNull(),
    labelId: uuid('label_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
  },
  table => [
    primaryKey({ name: 'card_label_pk', columns: [table.cardId, table.labelId] }),
    foreignKey({
      name: 'card_label_card_fk',
      columns: [table.projectId, table.cardId],
      foreignColumns: [card.projectId, card.id]
    }).onDelete('cascade'),
    foreignKey({
      name: 'card_label_label_fk',
      columns: [table.projectId, table.labelId],
      foreignColumns: [label.projectId, label.id]
    }).onDelete('restrict'),
    index('card_label_label_id_index').on(table.labelId)
  ]
)

export const labelRelations = relations(label, ({ one }) => ({
  project: one(project, {
    fields: [label.projectId],
    references: [project.id]
  })
}))
