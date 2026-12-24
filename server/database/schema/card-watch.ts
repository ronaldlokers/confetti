import { boolean, foreignKey, index, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core'

import { card } from './card'
import { projectMember } from './project-member'

/**
 * A person's own choice to watch a card (`watching` true) or to stop watching it (false). The author, assignees and
 * commenters watch without a row here: `listCardWatchers` derives them from the card, and a choice always wins.
 * Leaving the project removes the choice.
 */
export const cardWatch = pgTable(
  'card_watch',
  {
    projectId: uuid('project_id').notNull(),
    cardId: uuid('card_id').notNull(),
    userId: text('user_id').notNull(),
    watching: boolean('watching').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
  },
  table => [
    primaryKey({ name: 'card_watch_pk', columns: [table.cardId, table.userId] }),
    foreignKey({
      name: 'card_watch_card_fk',
      columns: [table.projectId, table.cardId],
      foreignColumns: [card.projectId, card.id]
    }).onDelete('cascade'),
    foreignKey({
      name: 'card_watch_member_fk',
      columns: [table.projectId, table.userId],
      foreignColumns: [projectMember.projectId, projectMember.userId]
    }).onDelete('cascade'),
    index('card_watch_project_user_index').on(table.projectId, table.userId)
  ]
)
