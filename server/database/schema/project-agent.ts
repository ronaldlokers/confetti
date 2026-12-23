import { index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'

import { user } from './auth'
import { project } from './project'

/**
 * Marks a user as an AI agent of one project. The agent is a user row (the history points to users) with an
 * unreachable email address and no account, so it can never sign in. Removing an agent deletes its project_member
 * row and keeps this one, so the history still shows it as an agent.
 */
export const projectAgent = pgTable(
  'project_agent',
  {
    userId: text('user_id').primaryKey().references(() => user.id, { onDelete: 'restrict' }),
    projectId: uuid('project_id').notNull().references(() => project.id, { onDelete: 'restrict' }),
    addedBy: text('added_by').references(() => user.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
  },
  table => [index('project_agent_project_id_idx').on(table.projectId)]
)
