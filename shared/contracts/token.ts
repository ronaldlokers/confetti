import { z } from 'zod'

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
