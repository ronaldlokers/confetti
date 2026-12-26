import { randomUUID } from 'node:crypto'

import { eq, inArray } from 'drizzle-orm'
import { afterAll, expect, test } from 'vitest'

import { session, user } from '#server/database/schema/auth'
import { project } from '#server/database/schema/project'
import { projectAgent } from '#server/database/schema/project-agent'
import { projectMember } from '#server/database/schema/project-member'
import { addAgent } from '#server/services/projects/agents'
import { database } from '~~/test/helpers/database'
import { uniquePrefix } from '~~/test/helpers/prefix'
import { auth } from './auth'

const userIds: string[] = []
const projectIds: string[] = []

afterAll(async () => {
  await database.delete(session).where(inArray(session.userId, userIds))
  await database.delete(projectAgent).where(inArray(projectAgent.projectId, projectIds))
  for (const id of projectIds) await database.delete(project).where(eq(project.id, id))
  await database.delete(user).where(inArray(user.id, userIds))
})

test('a session is created for a person, but never for an agent or a connector', async () => {
  const ownerId = randomUUID()
  await database.insert(user).values({ id: ownerId, name: 'Owner', email: `auth-${ownerId}@example.com` })
  userIds.push(ownerId)
  const [created] = await database.insert(project).values({ ownerId, name: 'Auth', prefix: uniquePrefix() }).returning()
  projectIds.push(created!.id)
  await database.insert(projectMember).values({ projectId: created!.id, userId: ownerId, role: 'owner' })
  const { agent } = (await addAgent(database, ownerId, created!.id, { name: 'Claude', role: 'member' }))!
  userIds.push(agent.userId)

  const botId = randomUUID()
  await database.insert(user).values({ id: botId, name: 'Acme', email: `auth-${botId}@example.com`, connectorId: 'auth-spec' })
  userIds.push(botId)

  const { internalAdapter } = await auth.$context
  expect(await internalAdapter.createSession(ownerId)).toMatchObject({ userId: ownerId })
  await expect(internalAdapter.createSession(agent.userId)).rejects.toMatchObject({ message: 'Agents cannot sign in' })
  await expect(internalAdapter.createSession(botId)).rejects.toMatchObject({ message: 'Connectors cannot sign in' })
  expect(await database.select().from(session).where(inArray(session.userId, [agent.userId, botId]))).toEqual([])
})
