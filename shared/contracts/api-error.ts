import { z } from 'zod'

export const apiErrorCodes = {
  400: 'validation',
  401: 'unauthenticated',
  403: 'forbidden',
  404: 'not_found',
  409: 'conflict',
  413: 'validation',
  422: 'validation',
  429: 'rate_limited'
} as const

export const validationDetailsSchema = z.array(z.object({ path: z.array(z.union([z.string(), z.number()])) }))

export const apiErrorSchema = z.strictObject({
  error: z.strictObject({
    code: z.enum([...Object.values(apiErrorCodes), 'internal_error']),
    message: z.string().min(1),
    details: validationDetailsSchema.optional()
  })
})

export type ApiError = z.infer<typeof apiErrorSchema>
