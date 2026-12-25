import { z } from 'zod'

import { PROJECT_MEMBER_ROLES } from '../constants/project'
import { createTokenSchema, hasPermission, noPermission } from './token'

/** What the consent page shows about a sign-in request of an app. */
export const oauthRequestResponseSchema = z.object({
  app: z.object({ name: z.string(), host: z.string() }),
  redirectUri: z.string(),
  // `canCreateProjects`, `read` and `write` are what the app may do now, when it was connected before.
  canCreateProjects: z.boolean(),
  projects: z.array(z.object({
    projectId: z.uuid(),
    prefix: z.string(),
    name: z.string(),
    role: z.enum(PROJECT_MEMBER_ROLES),
    read: z.boolean(),
    write: z.boolean()
  }))
})
export type OAuthRequestResponse = z.infer<typeof oauthRequestResponseSchema>

/** The answer of the person. `query` is the query string the consent page was opened with. */
export const oauthDecisionSchema = z.discriminatedUnion('accept', [
  z.strictObject({
    query: z.string(),
    accept: z.literal(true),
    projects: createTokenSchema.shape.projects,
    canCreateProjects: createTokenSchema.shape.canCreateProjects
  }).refine(hasPermission, noPermission),
  z.strictObject({ query: z.string(), accept: z.literal(false) })
])

/** Where to send the person: back to the app, with a code or an error. */
export const oauthDecisionResponseSchema = z.object({ url: z.string() })
