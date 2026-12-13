import { relations, sql } from 'drizzle-orm'
import { check, date, integer, pgTable, timestamp, unique, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core'

import { SECTION_TYPES, SPRINT_STATES } from '../../../shared/constants/project'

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
    // list, or sprint (only in a project in sprint mode). A sprint has a state; a list has none.
    type: varchar('type', { length: 10 }).notNull().default('list'),
    sprintState: varchar('sprint_state', { length: 10 }),
    startDate: date('start_date'),
    endDate: date('end_date'),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    // Set when the owner deletes the section: the row stays so cards' history keeps its name, and it is ignored everywhere else.
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull()
  },
  table => [
    uniqueIndex('section_one_active_sprint').on(table.projectId).where(sql`${table.sprintState} = 'active'`),
    unique('section_project_id_key_unique').on(table.projectId, table.key),
    check('section_type_valid', sql`${table.type} in (${sql.raw(SECTION_TYPES.map(type => `'${type}'`).join(', '))})`),
    check('section_sprint_state_valid', sql`(${table.type} = 'sprint' and ${table.sprintState} is not null and ${table.sprintState} in (${sql.raw(SPRINT_STATES.map(state => `'${state}'`).join(', '))})) or (${table.type} = 'list' and ${table.sprintState} is null)`)
  ]
)

export const sectionRelations = relations(section, ({ one }) => ({
  project: one(project, {
    fields: [section.projectId],
    references: [project.id]
  })
}))
