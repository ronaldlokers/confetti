import { relations } from 'drizzle-orm'
import { integer, pgTable, timestamp, unique, uuid, varchar } from 'drizzle-orm/pg-core'

import { project } from './project'

/** A project's backlog section. `key` is what `card.backlog_section` holds: inbox, refined, ready, or a uuid. */
export const section = pgTable(
  'section',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => project.id, { onDelete: 'cascade' }),
    key: varchar('key', { length: 36 }).notNull(),
    name: varchar('name', { length: 100 }).notNull(),
    position: integer('position').notNull(),
    // Set when the owner deletes the section: the row stays so cards' history keeps its name, and it is ignored everywhere else.
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull()
  },
  table => [
    unique('section_project_id_key_unique').on(table.projectId, table.key)
  ]
)

export const sectionRelations = relations(section, ({ one }) => ({
  project: one(project, {
    fields: [section.projectId],
    references: [project.id]
  })
}))
