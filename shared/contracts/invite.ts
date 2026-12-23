import { z } from 'zod'

// A link never gives the Owner role.
export const INVITE_ROLES = ['member', 'viewer'] as const
export const INVITE_EXPIRY_DAYS = [1, 7, 30] as const
export const INVITE_MAX_USES = 1000
export const INVITE_STATUSES = ['active', 'used', 'revoked', 'expired'] as const

/** Body of POST /projects/:id/invites. `maxUses` 1 is a single-use link. */
export const inviteCreateInputSchema = z.strictObject({
  role: z.enum(INVITE_ROLES),
  expiresInDays: z.union(INVITE_EXPIRY_DAYS.map(days => z.literal(days)) as [z.ZodLiteral<1>, z.ZodLiteral<7>, z.ZodLiteral<30>]),
  maxUses: z.int().min(1).max(INVITE_MAX_USES)
})

export const inviteResponseSchema = z.object({
  id: z.uuid(),
  // The first characters of the secret; the list shows …/join/<hint>.
  hint: z.string(),
  role: z.enum(INVITE_ROLES),
  status: z.enum(INVITE_STATUSES),
  expiresAt: z.string(),
  createdAt: z.string(),
  maxUses: z.number().int(),
  uses: z.number().int(),
  createdBy: z.string().nullable(),
  // The link, without the origin. Only an active link has one.
  path: z.string().nullable()
})

/** What GET /invites/:secret tells whoever holds the link. Only a working link names the project. */
export const invitePreviewSchema = z.discriminatedUnion('state', [
  z.object({
    state: z.literal('active'),
    // The id only for someone already in the project, so they can open it.
    project: z.object({ id: z.uuid().nullable(), name: z.string(), prefix: z.string() }),
    role: z.enum(INVITE_ROLES),
    createdBy: z.string().nullable(),
    expiresAt: z.string(),
    member: z.boolean()
  }),
  z.object({ state: z.enum(['expired', 'revoked', 'used', 'invalid']) })
])

/** The secret in the link, as a path segment. */
export const inviteSecretSchema = z.string().min(1).max(100)

export const inviteJoinResponseSchema = z.object({ projectId: z.uuid(), joined: z.boolean() })

export const inviteListResponseSchema = z.object({ items: z.array(inviteResponseSchema) })

export type InviteCreateInput = z.output<typeof inviteCreateInputSchema>
export type InviteResponse = z.output<typeof inviteResponseSchema>
export type InvitePreview = z.output<typeof invitePreviewSchema>
export type InviteListResponse = z.output<typeof inviteListResponseSchema>
