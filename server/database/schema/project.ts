import { relations, sql } from 'drizzle-orm'
import { check, index, integer, pgTable, text, timestamp, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core'

import { DEFAULT_BOARD_SECTION_KEY } from '../../../shared/constants/card'
import { DEFAULT_PROJECT_MODE, PROJECT_MODES, PROJECT_PREFIX_REGEX } from '../../../shared/constants/project'
import { user } from './auth'

export const project = pgTable(
  'project',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    ownerId: text('owner_id')
      .notNull()
      .references(() => user.id, { onDelete: 'restrict' }),
    name: varchar('name', { length: 100 }).notNull(),
    prefix: varchar('prefix', { length: 4 }).notNull(),
    // The section whose cards the board shows; always a live section of the project (the services keep it so).
    boardSectionKey: varchar('board_section_key', { length: 36 }).notNull().default(DEFAULT_BOARD_SECTION_KEY),
    // kanban (the default) or sprints; see PROJECT_MODES.
    mode: varchar('mode', { length: 10 }).notNull().default(DEFAULT_PROJECT_MODE),
    // Highest card number ever handed out; keeps numbers unique across deletes so an old key never points at another card.
    lastCardNumber: integer('last_card_number').notNull().default(0),
    // Set while the project is archived: readable, but every change except restore is rejected. The prefix stays reserved.
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull()
  },
  table => [
    index('project_owner_id_idx').on(table.ownerId),
    // One project per prefix in the whole installation, so a card key such as CF-42 names one card.
    uniqueIndex('project_prefix_unique').on(table.prefix),
    check('project_mode_valid', sql`${table.mode} in (${sql.raw(PROJECT_MODES.map(mode => `'${mode}'`).join(', '))})`),
    check('project_name_not_blank', sql`length(trim(${table.name})) > 0`),
    check(
      'project_prefix_format',
      sql`${table.prefix} ~ ${sql.raw(`'${PROJECT_PREFIX_REGEX.source}'`)}`
    )
  ]
)

export const projectRelations = relations(project, ({ one }) => ({
  owner: one(user, {
    fields: [project.ownerId],
    references: [user.id]
  })
}))
