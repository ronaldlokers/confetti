import { boolean, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'

import { user } from './auth'

/** Who gave or removed the administrator role, and when. No actor: the first account or the server command. */
export const adminRoleEvent = pgTable('admin_role_event', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
  actorId: text('actor_id').references(() => user.id, { onDelete: 'set null' }),
  granted: boolean('granted').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
})
