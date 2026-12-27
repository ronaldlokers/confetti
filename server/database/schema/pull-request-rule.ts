import { sql } from 'drizzle-orm'
import { check, foreignKey, pgTable, primaryKey, text, uuid, varchar } from 'drizzle-orm/pg-core'

import { projectStatus } from './project-status'

/** The status a project's cards move to when their pull requests open or merge. No row: nothing moves. */
export const pullRequestRule = pgTable('pull_request_rule', {
  projectId: uuid('project_id').notNull(),
  event: varchar('event', { length: 6 }).$type<'opened' | 'merged'>().notNull(),
  statusId: uuid('status_id').notNull(),
  /** Which base branches a merge counts in. Only read on the merged rule. */
  mergedInto: varchar('merged_into', { length: 7 }).$type<'default' | 'any' | 'named'>().notNull().default('default'),
  mergedBranches: text('merged_branches').array().notNull().default(sql`'{}'`)
}, table => [
  primaryKey({ columns: [table.projectId, table.event] }),
  // A status of the same project, and deleting it takes the rule along.
  foreignKey({ columns: [table.projectId, table.statusId], foreignColumns: [projectStatus.projectId, projectStatus.id] }).onDelete('cascade'),
  check('pull_request_rule_event_valid', sql`${table.event} in ('opened', 'merged')`),
  check('pull_request_rule_merged_into_valid', sql`${table.mergedInto} in ('default', 'any', 'named')`)
])

/** The statuses a rule may move a card out of. No rows: any status. */
export const pullRequestRuleFrom = pgTable('pull_request_rule_from', {
  projectId: uuid('project_id').notNull(),
  event: varchar('event', { length: 6 }).$type<'opened' | 'merged'>().notNull(),
  statusId: uuid('status_id').notNull()
}, table => [
  primaryKey({ columns: [table.projectId, table.event, table.statusId] }),
  foreignKey({ name: 'pull_request_rule_from_rule_fk', columns: [table.projectId, table.event], foreignColumns: [pullRequestRule.projectId, pullRequestRule.event] }).onDelete('cascade'),
  foreignKey({ name: 'pull_request_rule_from_status_fk', columns: [table.projectId, table.statusId], foreignColumns: [projectStatus.projectId, projectStatus.id] }).onDelete('cascade')
])
