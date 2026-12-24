import { z } from 'zod'

import { PROJECT_MEMBER_ROLES } from '../constants/project'

export const createTokenSchema = z.strictObject({
  name: z.string().trim().min(1).max(100),
  expiresAt: z.date().refine(date => date.getTime() > Date.now(), 'Expiry must be in the future'),
  projects: z.array(z.strictObject({
    projectId: z.uuid().toLowerCase(),
    read: z.boolean(),
    write: z.boolean()
  }).refine(scope => scope.read || scope.write, 'Choose at least one capability')).min(1)
    .refine(scopes => new Set(scopes.map(scope => scope.projectId)).size === scopes.length, 'Duplicate project')
})

export const issueTokenSchema = createTokenSchema.extend({
  expiresAt: z.iso.datetime({ offset: true }).transform(value => new Date(value)).pipe(createTokenSchema.shape.expiresAt)
})

/** The secret is shown once, when the token is created. */
export const tokenCreatedResponseSchema = z.object({ id: z.uuid(), secret: z.string() })

const capabilities = z.object({ read: z.boolean(), write: z.boolean() })

export const tokenListResponseSchema = z.array(z.object({
  id: z.uuid(),
  name: z.string(),
  prefix: z.string().describe('The first characters of the secret, to recognise it by.'),
  createdAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  lastUsedAt: z.iso.datetime().nullable(),
  revokedAt: z.iso.datetime().nullable(),
  projects: z.array(capabilities.extend({
    projectId: z.uuid(),
    name: z.string(),
    prefix: z.string(),
    role: z.enum(PROJECT_MEMBER_ROLES).nullable().describe('The role of the person now; null when they left the project.'),
    access: capabilities.describe('What the token can do now: the chosen scopes, limited by the role.')
  }))
}))
