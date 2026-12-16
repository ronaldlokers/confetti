import { sql } from 'drizzle-orm'
import { check, foreignKey, index, integer, pgTable, primaryKey, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core'

import { COMMENT_BODY_MAX_LENGTH } from '../../../shared/constants/card'
import { user } from './auth'
import { card } from './card'

/**
 * A comment on a card. Its text lives in card_comment_version; latest_version names the current one.
 * Deleting a comment sets deleted_at and deleted_by_id and keeps every version. Cards and users with comments
 * cannot be hard-deleted (restrict).
 */
export const cardComment = pgTable(
  'card_comment',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    cardId: uuid('card_id')
      .notNull()
      .references(() => card.id, { onDelete: 'restrict' }),
    authorId: text('author_id')
      .notNull()
      .references(() => user.id, { onDelete: 'restrict' }),
    latestVersion: integer('latest_version').default(1).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedById: text('deleted_by_id').references(() => user.id, { onDelete: 'restrict' })
  },
  table => [
    index('card_comment_card_id_created_at_index').on(table.cardId, table.createdAt),
    check('card_comment_latest_version_positive', sql`${table.latestVersion} > 0`),
    check('card_comment_deletion_complete', sql`(${table.deletedAt} is null) = (${table.deletedById} is null)`)
  ]
)

/** One version of a comment's Markdown, append-only: a trigger refuses updates (migration 0021). */
export const cardCommentVersion = pgTable(
  'card_comment_version',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    commentId: uuid('comment_id').notNull(),
    version: integer('version').notNull(),
    body: text('body').notNull(),
    editorId: text('editor_id')
      .notNull()
      .references(() => user.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
  },
  table => [
    unique('card_comment_version_comment_id_version_unique').on(table.commentId, table.version),
    foreignKey({
      name: 'card_comment_version_comment_fk',
      columns: [table.commentId],
      foreignColumns: [cardComment.id]
    }).onDelete('cascade'),
    check('card_comment_version_positive', sql`${table.version} > 0`),
    check('card_comment_version_body_not_blank', sql`${table.body} ~ '[^[:space:]]'`),
    check('card_comment_version_body_max_length', sql`char_length(${table.body}) <= ${sql.raw(String(COMMENT_BODY_MAX_LENGTH))}`)
  ]
)

/**
 * One user's reaction to a comment: at most one per emoji (the primary key). The emoji is a Unicode string from
 * REACTION_EMOJI, checked by the API. Reactions go with their comment when a card is hard-deleted.
 */
export const cardCommentReaction = pgTable(
  'card_comment_reaction',
  {
    commentId: uuid('comment_id')
      .notNull()
      .references(() => cardComment.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'restrict' }),
    emoji: text('emoji').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
  },
  table => [primaryKey({ columns: [table.commentId, table.userId, table.emoji] })]
)
