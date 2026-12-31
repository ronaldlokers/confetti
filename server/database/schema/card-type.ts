import { sql } from 'drizzle-orm'
import { boolean, check, integer, pgTable, text, timestamp, unique, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core'

import { CARD_TYPES, type CardType, type IssueKind } from '../../../shared/constants/card'
import { project } from './project'

export const cardType = pgTable(
  'card_type',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => project.id, { onDelete: 'cascade' }),
    // Which of the three kinds: epic (Collections), issue (Main) or task (Steps). Same values as card.type.
    level: varchar('level', { length: 20 }).$type<CardType>().notNull(),
    name: varchar('name', { length: 40 }).notNull(),
    pluralName: varchar('plural_name', { length: 40 }).notNull(),
    // A Tabler icon name without the i-tabler- prefix, and a label swatch name.
    icon: varchar('icon', { length: 40 }).notNull(),
    color: varchar('color', { length: 20 }).notNull(),
    description: text('description').notNull(),
    position: integer('position').notNull(),
    // The types of the level above a card of this type may sit under; null allows them all.
    parentTypeIds: uuid('parent_type_ids').array(),
    // Main types only; a step always has a parent (card_type_parent_valid).
    parentRequired: boolean('parent_required').notNull().default(false),
    // What the deprecated `issueKind` of the API calls this type.
    legacyKind: varchar('legacy_kind', { length: 20 }).$type<NonNullable<IssueKind>>(),
    // An archived type keeps its cards but takes no new ones.
    archivedAt: timestamp('archived_at', { withTimezone: true })
  },
  table => [
    uniqueIndex('card_type_project_id_name_unique').on(table.projectId, sql`lower(${table.name})`),
    unique('card_type_project_id_level_id_unique').on(table.projectId, table.level, table.id),
    unique('card_type_project_id_legacy_kind_unique').on(table.projectId, table.legacyKind),
    check('card_type_level_valid', sql`${table.level} in (${sql.raw(CARD_TYPES.map(value => `'${value}'`).join(', '))})`)
  ]
)
