/// <reference types="node" />
import { env } from 'node:process'

import { eq, inArray, or, sql } from 'drizzle-orm'
import { afterAll, afterEach } from 'vitest'

import { createDatabase } from '~~/server/database'
import { user } from '~~/server/database/schema/auth'
import { card } from '~~/server/database/schema/card'
import { cardLink } from '~~/server/database/schema/card-link'
import { cardComment, cardCommentReaction, cardCommentVersion } from '~~/server/database/schema/comment'
import { customField, customFieldOption } from '~~/server/database/schema/custom-field'
import { domainEvent } from '~~/server/database/schema/domain-event'
import { cardLabel, label } from '~~/server/database/schema/label'
import { notification } from '~~/server/database/schema/notification'
import { project } from '~~/server/database/schema/project'
import { section } from '~~/server/database/schema/section'
import { settleOpenPages } from '~~/test/helpers/page'

const databaseUrl = env.CONFETTI_DATABASE_URL

if (!databaseUrl) {
  throw new Error('CONFETTI_DATABASE_URL is required for E2E tests')
}

if (new URL(databaseUrl).pathname !== '/confetti_test') {
  throw new Error('E2E tests require the confetti_test database')
}

export const database = createDatabase(databaseUrl)

export interface CreatedRows {
  projectId?: string
  userId?: string
  email?: string
}

// Deletes what a test created, so the shared test database stays small. `take` hands over the
// ids the spec tracked and clears them there. Call it at the top level of a spec file.
export function registerCleanup(take: () => CreatedRows) {
  afterEach(async () => {
    await settleOpenPages()
    const { projectId, userId, email } = take()

    if (projectId || userId) {
      await database.transaction(async (transaction) => {
        await transaction.execute(sql`set local session_replication_role = replica`)
        await transaction
          .delete(domainEvent)
          .where(or(
            projectId ? eq(domainEvent.projectId, projectId) : undefined,
            userId ? eq(domainEvent.actorId, userId) : undefined
          ))
        if (projectId) {
          // Replica mode skips foreign key cascades, so every project table is cleared by hand.
          const cards = transaction.select({ id: card.id }).from(card).where(eq(card.projectId, projectId))
          const comments = transaction.select({ id: cardComment.id }).from(cardComment).where(inArray(cardComment.cardId, cards))
          await transaction.delete(cardCommentReaction).where(inArray(cardCommentReaction.commentId, comments))
          await transaction.delete(cardCommentVersion).where(inArray(cardCommentVersion.commentId, comments))
          await transaction.delete(cardComment).where(inArray(cardComment.cardId, cards))
          await transaction.delete(cardLink).where(or(inArray(cardLink.source, cards), inArray(cardLink.target, cards)))
          await transaction.delete(notification).where(eq(notification.projectId, projectId))
          await transaction.delete(cardLabel).where(eq(cardLabel.projectId, projectId))
          await transaction.delete(label).where(eq(label.projectId, projectId))
          await transaction.delete(card).where(eq(card.projectId, projectId))
          const fields = transaction.select({ id: customField.id }).from(customField).where(eq(customField.projectId, projectId))
          await transaction.delete(customFieldOption).where(inArray(customFieldOption.fieldId, fields))
          await transaction.delete(customField).where(eq(customField.projectId, projectId))
          await transaction.delete(section).where(eq(section.projectId, projectId))
          await transaction.delete(project).where(eq(project.id, projectId))
        }
      })
    }

    if (email) {
      await database.delete(user).where(eq(user.email, email))
    }
  })

  afterAll(async () => {
    // A spec that cleans up more than one project registers more than once.
    if (!database.$client.ended) await database.$client.end()
  })
}
