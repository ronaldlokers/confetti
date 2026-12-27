import { pgTable, text, timestamp, varchar } from 'drizzle-orm/pg-core'

/** What an administrator sets for the whole installation, one row per setting. No row is the default. */
export const installSetting = pgTable('install_setting', {
  name: varchar('name', { length: 50 }).primaryKey(),
  value: text('value').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
})
