import { defineEventHandler, useRuntimeConfig } from 'nuxt/server'

import { openApiDocument } from '#server/openapi/document'

let document: ReturnType<typeof openApiDocument> | undefined

// Public, so tools can load it by URL. It says nothing the source code does not.
export default defineEventHandler(() => document ??= openApiDocument(useRuntimeConfig().public.version))
