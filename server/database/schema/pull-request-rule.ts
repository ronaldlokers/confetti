import { sql } from 'drizzle-orm'
import { check, foreignKey, pgTable, primaryKey, uuid, varchar } from 'drizzle-orm/pg-core'

import { projectStatus } from './project-status'

/** The status a project's cards move to when their pull requests open or merge. No row: nothing moves. */
export const pullRequestRule = pgTable('pull_request_rule', {
  projectId: uuid('project_id').notNull(),
  event: varchar('event', { length: 6 }).$type<'opened' | 'merged'>().notNull(),
  statusId: uuid('status_id').notNull()
}, table => [
  primaryKey({ columns: [table.projectId, table.event] }),
  // A status of the same project, and deleting it takes the rule along.
  foreignKey({ columns: [table.projectId, table.statusId], foreignColumns: [projectStatus.projectId, projectStatus.id] }).onDelete('cascade'),
  check('pull_request_rule_event_valid', sql`${table.event} in ('opened', 'merged')`)
])
