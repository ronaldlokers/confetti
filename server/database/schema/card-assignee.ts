import { foreignKey, index, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core'

import { card } from './card'
import { projectMember } from './project-member'

/**
 * A person (or AI agent) working on a card. Several people can share a card. Only Owners and Members are assigned (the
 * service checks the role), and the foreign key keeps every assignee a member of the card's project. The services that
 * take a person out of the project, or down to Viewer, unassign them first so each removal writes its event.
 */
export const cardAssignee = pgTable(
  'card_assignee',
  {
    projectId: uuid('project_id').notNull(),
    cardId: uuid('card_id').notNull(),
    userId: text('user_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
  },
  table => [
    primaryKey({ name: 'card_assignee_pk', columns: [table.cardId, table.userId] }),
    foreignKey({
      name: 'card_assignee_card_fk',
      columns: [table.projectId, table.cardId],
      foreignColumns: [card.projectId, card.id]
    }).onDelete('cascade'),
    foreignKey({
      name: 'card_assignee_member_fk',
      columns: [table.projectId, table.userId],
      foreignColumns: [projectMember.projectId, projectMember.userId]
    }).onDelete('cascade'),
    index('card_assignee_project_user_index').on(table.projectId, table.userId)
  ]
)
