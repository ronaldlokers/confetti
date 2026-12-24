import { z } from 'zod'

// An agent is never an Owner.
export const AGENT_ROLES = ['member', 'viewer'] as const

const roleSchema = z.enum(AGENT_ROLES)

// How long a token works; regenerating renews it.
export const AGENT_TOKEN_DAYS = [30, 90, 365] as const
const expirySchema = z.union(AGENT_TOKEN_DAYS.map(days => z.literal(days)) as [z.ZodLiteral<30>, z.ZodLiteral<90>, z.ZodLiteral<365>]).default(365)

/** Body of POST /projects/:id/agents. */
export const agentCreateInputSchema = z.strictObject({ name: z.string().trim().min(1).max(100), role: roleSchema, expiresInDays: expirySchema })

/** Body of POST /projects/:id/agents/:agentId/token. */
export const agentTokenInputSchema = z.strictObject({ expiresInDays: expirySchema })

/** Body of PATCH /projects/:id/agents/:agentId. */
export const agentUpdateInputSchema = z.strictObject({ role: roleSchema })

export const agentResponseSchema = z.object({
  userId: z.string().min(1).max(64),
  name: z.string(),
  role: roleSchema,
  // Null when the person who added the agent has left.
  addedBy: z.string().nullable(),
  createdAt: z.iso.datetime(),
  tokenLastUsedAt: z.iso.datetime().nullable(),
  // When the working token stops; null when it has none (revoked).
  tokenExpiresAt: z.iso.datetime().nullable()
})

/** What changing an agent's role answers. */
export const agentRoleResponseSchema = agentResponseSchema.pick({ userId: true, role: true })

export const agentListResponseSchema = z.object({ items: z.array(agentResponseSchema) })

/** The secret is shown once, when the agent is added or its token regenerated. */
export const agentTokenResponseSchema = z.object({ secret: z.string() })
export const agentCreatedResponseSchema = z.object({ agent: agentResponseSchema, secret: z.string() })

export type AgentTokenResponse = z.output<typeof agentTokenResponseSchema>
export type AgentResponse = z.output<typeof agentResponseSchema>
export type AgentListResponse = z.output<typeof agentListResponseSchema>
export type AgentCreatedResponse = z.output<typeof agentCreatedResponseSchema>
