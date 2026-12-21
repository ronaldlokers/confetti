import { relations, sql } from 'drizzle-orm'
import { check, integer, pgTable, timestamp, unique, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core'

import { CARD_STATUSES, type CardStatus } from '../../../shared/constants/card'
import { project } from './project'

// A project's own ordered statuses. Each belongs to a category (to do, in progress, done); overviews,
// sprint progress and completion dates work from the category, never from the name.
export const projectStatus = pgTable(
  'project_status',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => project.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 40 }).notNull(),
    category: varchar('category', { length: 11 }).$type<CardStatus>().notNull(),
    position: integer('position').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
  },
  table => [
    // Lets card reference (project_id, status_id), so a card can only hold a status of its own project.
    unique('project_status_project_id_id_unique').on(table.projectId, table.id),
    uniqueIndex('project_status_project_id_name_unique').on(table.projectId, sql`lower(${table.name})`),
    check('project_status_category_valid', sql`${table.category} in (${sql.raw(CARD_STATUSES.map(value => `'${value}'`).join(', '))})`),
    check('project_status_name_not_blank', sql`length(trim(${table.name})) > 0`),
    check('project_status_position_positive', sql`${table.position} > 0`)
  ]
)

export const projectStatusRelations = relations(projectStatus, ({ one }) => ({
  project: one(project, { fields: [projectStatus.projectId], references: [project.id] })
}))
