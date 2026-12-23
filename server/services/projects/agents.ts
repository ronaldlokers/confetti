import { randomUUID } from 'node:crypto'

import { and, asc, eq, isNull, sql } from 'drizzle-orm'
import type { z } from 'zod'

import type { Database } from '#server/database'
import { user } from '#server/database/schema/auth'
import { personalAccessToken } from '#server/database/schema/personal-access-token'
import { projectAgent } from '#server/database/schema/project-agent'
import { projectMember } from '#server/database/schema/project-member'
import { unassignPerson } from '#server/services/cards/card-assignees'
import { assertProjectNotArchived } from '#server/services/projects/archive-project'
import { requireProjectRole } from '#server/services/projects/project-access'
import { createToken } from '#server/services/tokens/personal-access-tokens'
import type { AgentResponse, AGENT_ROLES } from '#shared/contracts/agent'
import { agentCreateInputSchema, agentTokenInputSchema, agentUpdateInputSchema } from '#shared/contracts/agent'

type TransactionalDatabase = Pick<Database, 'transaction'>
type AgentRole = (typeof AGENT_ROLES)[number]

/** Runs `change` as an Owner with the project locked and not archived; undefined when the actor is not in the project. */
async function asOwner<T>(database: TransactionalDatabase, actorId: string, projectId: string, change: (transaction: Parameters<Parameters<TransactionalDatabase['transaction']>[0]>[0]) => Promise<T>) {
  return database.transaction(async (transaction) => {
    if (!await requireProjectRole(transaction, actorId, { id: projectId }, 'owner', true)) return undefined
    await assertProjectNotArchived(transaction, projectId)
    return change(transaction)
  })
}

/** An agent still in the project (not removed). */
async function activeAgent(database: Pick<Database, 'select'>, projectId: string, agentId: string) {
  const [found] = await database.select({ userId: projectAgent.userId, name: user.name }).from(projectAgent)
    .innerJoin(projectMember, and(eq(projectMember.projectId, projectAgent.projectId), eq(projectMember.userId, projectAgent.userId)))
    .innerJoin(user, eq(user.id, projectAgent.userId))
    .where(and(eq(projectAgent.projectId, projectId), eq(projectAgent.userId, agentId)))
  return found
}

const revokeTokens = (database: Pick<Database, 'update'>, agentId: string) =>
  database.update(personalAccessToken).set({ revokedAt: new Date() })
    .where(and(eq(personalAccessToken.ownerId, agentId), isNull(personalAccessToken.revokedAt)))

const issueToken = async (database: TransactionalDatabase, projectId: string, agent: { userId: string, name: string }, days: number) => {
  const token = await createToken(database, agent.userId, {
    name: agent.name,
    expiresAt: new Date(Date.now() + days * 86_400_000),
    projects: [{ projectId, read: true, write: true }]
  })
  if (!token) throw new Error('Agent token was not created')
  return token.secret
}

/** The agents in a project with the person who added each. Owners only; undefined when the actor is not in the project. */
export async function listAgents(database: Pick<Database, 'select'>, actorId: string, projectId: string): Promise<AgentResponse[] | undefined> {
  if (!await requireProjectRole(database, actorId, { id: projectId }, 'owner')) return undefined
  const adder = sql<string | null>`(select name from "user" where "user"."id" = ${projectAgent.addedBy})`
  const lastUsed = sql<Date | null>`(select max(${personalAccessToken.lastUsedAt}) from ${personalAccessToken} where ${personalAccessToken.ownerId} = ${projectAgent.userId})`
  const expires = sql<Date | null>`(select max(${personalAccessToken.expiresAt}) from ${personalAccessToken} where ${personalAccessToken.ownerId} = ${projectAgent.userId} and ${personalAccessToken.revokedAt} is null)`
  const rows = await database.select({
    userId: user.id, name: user.name, role: projectMember.role, addedBy: adder, createdAt: projectAgent.createdAt, tokenLastUsedAt: lastUsed, tokenExpiresAt: expires
  }).from(projectAgent)
    .innerJoin(projectMember, and(eq(projectMember.projectId, projectAgent.projectId), eq(projectMember.userId, projectAgent.userId)))
    .innerJoin(user, eq(user.id, projectAgent.userId))
    .where(eq(projectAgent.projectId, projectId))
    .orderBy(asc(sql`lower(${user.name})`), asc(user.id))
  return rows.map(row => ({
    ...row,
    role: row.role as AgentRole,
    createdAt: row.createdAt.toISOString(),
    // The raw subquery comes back as text.
    tokenLastUsedAt: row.tokenLastUsedAt ? new Date(row.tokenLastUsedAt).toISOString() : null,
    tokenExpiresAt: row.tokenExpiresAt ? new Date(row.tokenExpiresAt).toISOString() : null
  }))
}

/** Adds an agent with its first token. Owners only; undefined when the actor is not in the project. */
export async function addAgent(database: TransactionalDatabase, actorId: string, projectId: string, input: z.input<typeof agentCreateInputSchema>) {
  const { name, role, expiresInDays } = agentCreateInputSchema.parse(input)
  return asOwner(database, actorId, projectId, async (transaction) => {
    const id = randomUUID()
    // `.invalid` never resolves, and without an account row nobody can sign in as the agent.
    const [actor] = await transaction.select({ name: user.name }).from(user).where(eq(user.id, actorId))
    const [agent] = await transaction.insert(user).values({ id, name, email: `agent-${id}@agents.invalid` }).returning({ createdAt: user.createdAt })
    await transaction.insert(projectAgent).values({ userId: id, projectId, addedBy: actorId })
    await transaction.insert(projectMember).values({ projectId, userId: id, role })
    const secret = await issueToken(transaction, projectId, { userId: id, name }, expiresInDays)
    return { agent: { userId: id, name, role, addedBy: actor?.name ?? null, createdAt: agent!.createdAt.toISOString(), tokenLastUsedAt: null, tokenExpiresAt: new Date(Date.now() + expiresInDays * 86_400_000).toISOString() }, secret }
  })
}

/** Replaces the agent's token: the old ones stop working at once. False when the agent is not in the project. */
export function regenerateAgentToken(database: TransactionalDatabase, actorId: string, projectId: string, agentId: string, input: z.input<typeof agentTokenInputSchema> = {}) {
  const { expiresInDays } = agentTokenInputSchema.parse(input)
  return asOwner(database, actorId, projectId, async (transaction) => {
    const agent = await activeAgent(transaction, projectId, agentId)
    if (!agent) return false
    await revokeTokens(transaction, agentId)
    return { secret: await issueToken(transaction, projectId, agent, expiresInDays) }
  })
}

/** Gives an agent Viewer or Member. False when the agent is not in the project. */
export async function setAgentRole(database: TransactionalDatabase, actorId: string, projectId: string, agentId: string, input: AgentRole) {
  // Never Owner, whoever calls this.
  const { role } = agentUpdateInputSchema.parse({ role: input })
  return asOwner(database, actorId, projectId, async (transaction) => {
    if (!await activeAgent(transaction, projectId, agentId)) return false
    if (role === 'viewer') await unassignPerson(transaction, actorId, projectId, agentId)
    await transaction.update(projectMember).set({ role }).where(and(eq(projectMember.projectId, projectId), eq(projectMember.userId, agentId)))
    return true
  })
}

/** Ends the agent's access and revokes its tokens. Its user row stays, so the history keeps its name and mark. */
export function removeAgent(database: TransactionalDatabase, actorId: string, projectId: string, agentId: string) {
  return asOwner(database, actorId, projectId, async (transaction) => {
    if (!await activeAgent(transaction, projectId, agentId)) return false
    await unassignPerson(transaction, actorId, projectId, agentId)
    await transaction.delete(projectMember).where(and(eq(projectMember.projectId, projectId), eq(projectMember.userId, agentId)))
    await revokeTokens(transaction, agentId)
    return true
  })
}
