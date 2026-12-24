import { z } from 'zod'

import { PROJECT_MEMBER_ROLES } from '../constants/project'

const roleSchema = z.enum(PROJECT_MEMBER_ROLES)
const userIdSchema = z.string().min(1).max(64)

/** Body of POST /projects/:id/members. */
export const memberAddInputSchema = z.strictObject({ userId: userIdSchema, role: roleSchema })

/** Body of PATCH /projects/:id/members/:userId. */
export const memberUpdateInputSchema = z.strictObject({ role: roleSchema })

/** Query of GET /projects/:id/people: part of a name or email address, or a full email address. */
export const personSearchQuerySchema = z.object({ q: z.string().trim().min(2).max(254).describe('Part of a name or email address, or a full email address.') })

export const memberResponseSchema = z.object({
  userId: userIdSchema,
  name: z.string(),
  // Only Owners see email addresses.
  email: z.string().nullable(),
  role: roleSchema,
  // True for the signed-in person.
  you: z.boolean()
})

/** What adding a member or changing a role answers. */
export const memberRoleResponseSchema = memberResponseSchema.pick({ userId: true, role: true })

export const memberListResponseSchema = z.object({ items: z.array(memberResponseSchema) })

export const personResponseSchema = z.object({
  userId: userIdSchema,
  name: z.string(),
  email: z.string(),
  // A project the person shares with the signed-in Owner; null when found by the full email address only.
  sharedProject: z.string().nullable()
})

export const personListResponseSchema = z.object({ items: z.array(personResponseSchema) })

export type MemberAddInput = z.output<typeof memberAddInputSchema>
export type MemberResponse = z.output<typeof memberResponseSchema>
export type MemberListResponse = z.output<typeof memberListResponseSchema>
export type PersonResponse = z.output<typeof personResponseSchema>
export type PersonListResponse = z.output<typeof personListResponseSchema>
