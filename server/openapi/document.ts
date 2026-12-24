import { z } from 'zod'

import type { apiErrorCodes } from '#shared/contracts/api-error'
import { cardKeySchema } from '#shared/contracts/card'
import { operations, requestSchemas, responseSchemas, type Operation } from './operations'

type JsonSchema = Record<string, unknown>
type ErrorStatus = keyof typeof apiErrorCodes

// Clients must accept fields a later version adds, so only strict objects are closed.
const options = {
  override: ({ zodSchema, jsonSchema }: { zodSchema: z.core.$ZodTypes, jsonSchema: JsonSchema }) => {
    if (zodSchema._zod.def.type === 'object' && !zodSchema._zod.def.catchall) delete jsonSchema.additionalProperties
  }
}

function jsonSchema(schema: z.ZodType, io: 'input' | 'output'): JsonSchema {
  const { $schema, ...rest } = z.toJSONSchema(schema, { ...options, io })
  return rest
}

const errorDescriptions: Partial<Record<ErrorStatus, string>> = {
  400: 'Invalid JSON, fields or query parameters. `details` lists the paths of the invalid fields.',
  401: 'Missing, invalid, expired or revoked credentials.',
  403: 'The token lacks the scope, or the role in the project does not allow this.',
  404: 'Not found, or not in a project the caller is a member of.',
  409: 'In conflict with the current state, such as an archived card or project.',
  422: 'The input breaks a business rule.'
}

const pathParameters: Record<string, JsonSchema> = {
  id: { schema: { type: 'string', format: 'uuid' }, description: 'The project id.' },
  key: { schema: jsonSchema(cardKeySchema, 'input') },
  commentId: { schema: { type: 'string', format: 'uuid' } },
  linkId: { schema: { type: 'string', format: 'uuid' } },
  labelId: { schema: { type: 'string', format: 'uuid' } },
  emoji: { schema: { type: 'string' }, description: 'One emoji, percent-encoded.' }
}

const reference = (kind: 'schemas' | 'responses', name: string | number) => ({ $ref: `#/components/${kind}/${name}` })

/** Named schemas that point at each other with $ref instead of repeating themselves. */
function components(schemas: Record<string, z.ZodType>, io: 'input' | 'output') {
  const registry = z.registry<{ id: string }>()
  for (const [id, schema] of Object.entries(schemas)) registry.add(schema, { id })
  const converted = z.toJSONSchema(registry, { ...options, io, uri: id => reference('schemas', id).$ref })
  return Object.fromEntries(Object.entries(converted.schemas).map(([name, { $schema, $id, ...schema }]) => [name, schema]))
}

/** `v1/cards/[key]/links/index.get.ts` is GET /api/v1/cards/{key}/links. */
export function route(file: string) {
  const [, name, method] = /^(.+)\.(get|post|put|patch|delete)\.ts$/.exec(file)!
  return { method: method!, path: `/api/${name!.replace(/\/index$/, '').replace(/\[(\w+)\]/g, '{$1}')}` }
}

/** Every status an operation can answer with, besides 5xx: the first one is the success. */
export function statuses(file: string, { access, body, errors = [], query, response, status }: Operation) {
  const inProject = !access
  const all: number[] = [401, ...errors]
  if (query || body) all.push(400)
  if (inProject) all.push(403, 404)
  // Every write refuses an archived project.
  if (inProject && route(file).method !== 'get') all.push(409)
  return [response ? status ?? 200 : 204, ...[...new Set(all)].sort()]
}

function parameters(path: string, query?: z.ZodObject) {
  const fields = query ? jsonSchema(query, 'input') as { properties: Record<string, JsonSchema> } : { properties: {} }
  return [
    ...[...path.matchAll(/\{(\w+)\}/g)].map(([, name]) => ({ name, in: 'path', required: true, ...pathParameters[name!] })),
    // A preprocessed field counts as required in JSON Schema, so ask the contract itself.
    ...Object.entries(fields.properties).map(([name, { description, ...schema }]) => ({
      name, in: 'query', required: !query!.shape[name]!.safeParse(undefined).success, description, schema
    }))
  ]
}

function describeOperation(file: string, operation: Operation) {
  const { access, body, description, id, query, response, summary, tag } = operation
  const { method, path } = route(file)
  const [success, ...errors] = statuses(file, operation)
  return {
    operationId: id,
    tags: [tag],
    summary,
    description,
    security: access === 'public' ? [] : [{ token: [method === 'get' ? 'read' : 'write'] }, { session: [] }],
    parameters: parameters(path, query),
    requestBody: body && { required: true, content: { 'application/json': { schema: reference('schemas', body) } } },
    responses: {
      [success!]: response
        ? { description: 'Success', content: { 'application/json': { schema: reference('schemas', response) } } }
        : { description: 'Success, without a body' },
      ...Object.fromEntries(errors.map(status => [status, reference('responses', status)])),
      '5XX': reference('responses', '5XX')
    }
  }
}

const errorResponse = (description: string) => ({ description, content: { 'application/json': { schema: reference('schemas', 'Error') } } })

/** The OpenAPI 3.1 document of the endpoints in operations.ts, with schemas generated from the shared contracts. */
export function openApiDocument(version: string) {
  const paths: Record<string, Record<string, unknown>> = {}
  for (const [file, operation] of Object.entries(operations)) {
    const { method, path } = route(file)
    paths[path] = { ...paths[path], [method]: describeOperation(file, operation) }
  }

  // Through JSON, so what is left undefined is left out.
  return JSON.parse(JSON.stringify({
    openapi: '3.1.0',
    info: {
      title: 'Confetti API',
      version,
      description: 'Read and change the cards of a Confetti project. Errors use an HTTP status and one JSON object: branch on `error.code`, since the English `error.message` can change. This document does not cover every endpoint yet.'
    },
    servers: [{ url: '/' }],
    paths,
    components: {
      securitySchemes: {
        token: {
          type: 'http',
          scheme: 'bearer',
          description: 'A personal access token (Account, API tokens) or the token of an agent. A token has a `read` and a `write` scope per project; each operation lists the one it needs. It never does more than the role of its person or agent: a Viewer only reads, a Member also writes. A token takes precedence over a session.'
        },
        session: {
          type: 'apiKey',
          in: 'cookie',
          name: 'better-auth.session_token',
          description: 'The session of a signed-in browser. Over HTTPS the name starts with `__Secure-`.'
        }
      },
      responses: {
        ...Object.fromEntries(Object.entries(errorDescriptions).map(([status, description]) => [status, errorResponse(description)])),
        '5XX': errorResponse('Unexpected failure, with the code `internal_error`.')
      },
      schemas: { ...components(responseSchemas, 'output'), ...components(requestSchemas, 'input') }
    }
  }))
}
