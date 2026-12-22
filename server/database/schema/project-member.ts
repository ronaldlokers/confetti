import { relations, sql } from 'drizzle-orm'
import { check, index, pgTable, primaryKey, text, timestamp, uuid, varchar } from 'drizzle-orm/pg-core'

import { PROJECT_MEMBER_ROLES, type ProjectMemberRole } from '../../../shared/constants/project'
import { user } from './auth'
import { project } from './project'

/**
 * A person in a project with a role. A person is in a project at most once (the primary key). The services keep
 * every project at one Owner or more; see services/projects/members.ts.
 */
export const projectMember = pgTable(
  'project_member',
  {
    projectId: uuid('project_id')
      .notNull()
      .references(() => project.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    role: varchar('role', { length: 10 }).$type<ProjectMemberRole>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull()
  },
  table => [
    primaryKey({ name: 'project_member_pk', columns: [table.projectId, table.userId] }),
    index('project_member_user_id_idx').on(table.userId),
    check('project_member_role_valid', sql`${table.role} in (${sql.raw(PROJECT_MEMBER_ROLES.map(role => `'${role}'`).join(', '))})`)
  ]
)

export const projectMemberRelations = relations(projectMember, ({ one }) => ({
  project: one(project, { fields: [projectMember.projectId], references: [project.id] }),
  user: one(user, { fields: [projectMember.userId], references: [user.id] })
}))
