/// <reference types="node" />
import { inArray, or, sql } from 'drizzle-orm'
import { afterEach } from 'vitest'

import { user } from '~~/server/database/schema/auth'
import { card } from '~~/server/database/schema/card'
import { cardComment } from '~~/server/database/schema/comment'
import { domainEvent } from '~~/server/database/schema/domain-event'
import { project } from '~~/server/database/schema/project'
import { projectAgent } from '~~/server/database/schema/project-agent'
import { database } from '~~/test/helpers/database'
import { settleOpenPages } from '~~/test/helpers/page'

/** The database of this run. The server and every e2e file share it, so each file removes what it created. */
export { database }

export interface CreatedRows {
  projectId?: string
  projectIds?: string[]
  userId?: string
  email?: string
  emails?: string[]
}

/**
 * Deletes these users and projects, with everything in them. Projects owned by the users are found here, so a test
 * that fails before it stored a project id still leaves nothing behind. For rows a whole file shares, call it in afterAll.
 */
export async function deleteCreatedRows({ projectId, projectIds = [], userId, email, emails = [] }: CreatedRows) {
  await settleOpenPages()
  const addresses = [...emails, ...email ? [email] : []]
  const givenProjects = [...projectIds, ...projectId ? [projectId] : []]
  if (!addresses.length && !givenProjects.length && !userId) return

  await database.transaction(async (transaction) => {
    const users = (await transaction.select({ id: user.id }).from(user).where(inArray(user.email, addresses))).map(row => row.id)
    if (userId) users.push(userId)
    // Locked in the order of syncProjectOwners, so the two never wait for each other.
    const projects = (await transaction.select({ id: project.id }).from(project)
      .where(or(inArray(project.id, givenProjects), inArray(project.ownerId, users)))
      .orderBy(project.id).for('update')).map(row => row.id)
    const agents = (await transaction.select({ id: projectAgent.userId }).from(projectAgent)
      .where(inArray(projectAgent.projectId, projects))).map(row => row.id)
    users.push(...agents)

    // Domain events are append-only. The replica role skips the trigger that guards them, but also every cascade.
    await transaction.execute(sql`set local session_replication_role = replica`)
    await transaction.delete(domainEvent).where(or(inArray(domainEvent.projectId, projects), inArray(domainEvent.actorId, users)))
    await transaction.execute(sql`set local session_replication_role = origin`)

    // These restrict the delete of their parent; all other project tables cascade.
    const cards = transaction.select({ id: card.id }).from(card).where(inArray(card.projectId, projects))
    await transaction.delete(cardComment).where(inArray(cardComment.cardId, cards))
    await transaction.delete(card).where(inArray(card.projectId, projects))
    await transaction.delete(projectAgent).where(inArray(projectAgent.projectId, projects))
    await transaction.delete(project).where(inArray(project.id, projects))
    await transaction.delete(user).where(inArray(user.id, users))
  })
}

/** Deletes what each test created, also when it failed. `take` hands over the rows the spec tracked and clears them there. */
export function registerCleanup(take: () => CreatedRows) {
  afterEach(() => deleteCreatedRows(take()))
}
