import { z } from 'zod'

import { PROJECT_MEMBER_ROLES } from '../constants/project'

const tokenFields = z.strictObject({
  name: z.string().trim().min(1).max(100),
  expiresAt: z.date().refine(date => date.getTime() > Date.now(), 'Expiry must be in the future'),
  projects: z.array(z.strictObject({
    projectId: z.uuid().toLowerCase(),
    read: z.boolean(),
    write: z.boolean()
  }).refine(scope => scope.read || scope.write, 'Choose at least one capability'))
    .refine(scopes => new Set(scopes.map(scope => scope.projectId)).size === scopes.length, 'Duplicate project'),
  canCreateProjects: z.boolean().default(false).describe('Whether it may create projects. It gets read and write access to each project it creates.')
})

/** Creating projects counts as a permission, so a credential with it needs no project yet. */
export const hasPermission = (choice: { projects: unknown[], canCreateProjects: boolean }) => choice.canCreateProjects || choice.projects.length > 0
export const noPermission = { path: ['projects'], message: 'Choose at least one permission' }

export const createTokenSchema = tokenFields.refine(hasPermission, noPermission)

export const issueTokenSchema = tokenFields.extend({
  expiresAt: z.iso.datetime({ offset: true }).transform(value => new Date(value)).pipe(tokenFields.shape.expiresAt)
}).refine(hasPermission, noPermission)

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
  canCreateProjects: z.boolean(),
  projects: z.array(capabilities.extend({
    projectId: z.uuid(),
    name: z.string(),
    prefix: z.string(),
    role: z.enum(PROJECT_MEMBER_ROLES).nullable().describe('The role of the person now; null when they left the project.'),
    access: capabilities.describe('What the token can do now: the chosen scopes, limited by the role.')
  }))
}))
