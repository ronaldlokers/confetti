import { createError } from 'nuxt/server'
import { z } from 'zod'

import { apiErrorCodes, apiErrorSchema, validationDetailsSchema, type ApiError } from '#shared/contracts/api-error'

/** The versioned API and the MCP server: they accept a token and answer an error with the standard JSON. */
export const isApiPath = (path: string) => /^\/(api\/v1\/|mcp(?=[/?]|$))/.test(path)

export function apiError(statusCode: keyof typeof apiErrorCodes, message: string) {
  const data: ApiError = { error: { code: apiErrorCodes[statusCode], message } }
  return createError({ statusCode, statusMessage: statusCode === 409 ? 'Conflict' : message, message, data })
}

const validationData = z.object({ issues: validationDetailsSchema })

export function apiErrorBody(status: number, data: unknown): ApiError {
  if (Object.hasOwn(apiErrorCodes, status)) {
    const parsed = apiErrorSchema.safeParse(data)
    if (parsed.success) return parsed.data
  }

  // Nuxt validation issues may contain submitted values. Only expose field paths.
  if (status === 400) {
    const details = validationData.safeParse(data).data?.issues
    return { error: { code: 'validation', message: 'Validation failed', details } }
  }
  if (status === 404) return { error: { code: 'not_found', message: 'Not found' } }
  return { error: { code: 'internal_error', message: 'Request failed' } }
}
