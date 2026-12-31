import { z } from 'zod'

import type { apiErrorCodes } from '#shared/contracts/api-error'
import { cardKeySchema } from '#shared/contracts/card'
import { inviteSecretSchema } from '#shared/contracts/invite'
import { memberResponseSchema } from '#shared/contracts/member'
import { sectionResponseSchema } from '#shared/contracts/section'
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
  400: 'Invalid JSON, fields, query parameters or `Idempotency-Key`. `details` lists the paths of the invalid fields.',
  401: 'Missing, invalid, expired or revoked credentials.',
  403: 'The token lacks the scope, the operation needs a session, or the role in the project does not allow this.',
  404: 'Not found, or not in a project the caller is a member of.',
  409: 'In conflict with the current state, such as an archived card or project, or an `Idempotency-Key` used for another request.',
  413: 'The file is larger than allowed.',
  422: 'The input breaks a business rule.',
  429: 'Too many requests; try again in a minute.'
}

const uuid = { type: 'string', format: 'uuid' }
const userId = { schema: jsonSchema(memberResponseSchema.shape.userId, 'input') }

// By the path segment before it too: an `id` or `key` is not always the same thing.
const pathParameters: Record<string, Pick<Parameter, 'schema' | 'description'>> = {
  'projects/{id}': { schema: uuid, description: 'The project id.' },
  'cards/{key}': { schema: jsonSchema(cardKeySchema, 'input') },
  'comments/{commentId}': { schema: uuid },
  'links/{linkId}': { schema: uuid },
  'attachments/{attachmentId}': { schema: uuid },
  'reminders/{reminderId}': { schema: uuid },
  'pull-requests/{pullRequestId}': { schema: uuid },
  'labels/{labelId}': { schema: uuid },
  'reactions/{emoji}': { schema: { type: 'string' }, description: 'One emoji, percent-encoded.' },
  'sections/{key}': { schema: jsonSchema(sectionResponseSchema.shape.key, 'input'), description: 'The section key: `inbox`, `refined`, `ready` or a UUID.' },
  'statuses/{statusId}': { schema: uuid },
  'card-types/{typeId}': { schema: uuid },
  'repositories/{repositoryId}': { schema: uuid },
  'custom-fields/{fieldId}': { schema: uuid },
  'members/{userId}': userId,
  'agents/{agentId}': { ...userId, description: 'The `userId` of the agent.' },
  'invites/{inviteId}': { schema: uuid },
  'invites/{secret}': { schema: jsonSchema(inviteSecretSchema, 'input'), description: 'The last part of the invite link.' },
  'notifications/{id}': { schema: uuid },
  'tokens/{id}': { schema: uuid },
  'users/{id}': userId
}

const idempotencyKey = {
  name: 'Idempotency-Key',
  in: 'header',
  required: false,
  description: 'A unique value, such as a UUID, that makes the request safe to send again for 24 hours: a retry gets the first response and creates nothing. Returns 409 when the key was used for another request.',
  schema: { type: 'string', minLength: 1, maxLength: 255, pattern: '^[!-~]+$' }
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
export function statuses(file: string, { access, body, download, errors = [], query, response, session, status }: Operation) {
  const inProject = !access
  const all: number[] = [...errors]
  // The bearer middleware refuses a bad token on every versioned route, public ones included.
  if (file.startsWith('v1/')) all.push(401)
  if (session) all.push(403)
  if (query || body) all.push(400)
  if (inProject) all.push(403, 404)
  // Every write refuses an archived project.
  if (inProject && route(file).method !== 'get') all.push(409)
  return [response || download ? status ?? 200 : 204, ...[...new Set(all)].sort()]
}

interface Parameter { name: string, in: string, required: boolean, description?: string, schema: JsonSchema }

type Field = { name: string, required: boolean, description: string | undefined, schema: JsonSchema }

/** The fields of a query or body, each with its own JSON Schema. A union has those of every variant. */
export function inputFields(schema: z.ZodObject | z.ZodDiscriminatedUnion): Field[] {
  if (schema instanceof z.ZodDiscriminatedUnion) {
    const variants = (schema.options as z.ZodObject[]).map(inputFields)
    return [...new Set(variants.flat().map(field => field.name))].map((name) => {
      const found = variants.flatMap(fields => fields.filter(field => field.name === name))
      const schemas = [...new Map(found.map(field => [JSON.stringify(field.schema), field.schema])).values()]
      return {
        name,
        required: found.length === variants.length && found.every(field => field.required),
        description: found[0]!.description,
        schema: schemas.length === 1 ? schemas[0]! : { anyOf: schemas }
      }
    })
  }
  const { properties } = jsonSchema(schema, 'input') as { properties: Record<string, JsonSchema> }
  return Object.entries(properties).map(([name, { description, ...rest }]) => ({
    // A preprocessed field counts as required in JSON Schema, so ask the contract itself.
    name, required: !schema.shape[name]!.safeParse(undefined).success, description: description as string | undefined, schema: rest
  }))
}

export function parameters(path: string, query?: z.ZodObject, retryable?: true): Parameter[] {
  return [
    ...[...path.matchAll(/[\w-]+\/\{(\w+)\}/g)].map(([segment, name]) => ({ name: name!, in: 'path', required: true, ...pathParameters[segment]! })),
    ...query ? inputFields(query).map(field => ({ ...field, in: 'query' })) : [],
    ...retryable ? [idempotencyKey] : []
  ]
}

const binary = { 'application/octet-stream': { schema: { type: 'string', format: 'binary' } } }

const content = (schema: keyof typeof responseSchemas, type = 'application/json') => ({ [type]: { schema: reference('schemas', schema) } })

function describeOperation(file: string, operation: Operation) {
  const { access, body, contentType, description, download, failure, id, query, response, retryable, session, summary, tag, upload } = operation
  const { method, path } = route(file)
  const [success, ...errors] = statuses(file, operation)
  return {
    operationId: id,
    tags: [tag],
    summary,
    description,
    security: access === 'public' ? [] : [...session ? [] : [{ token: [method === 'get' ? 'read' : 'write'] }], { session: [] }],
    parameters: parameters(path, query, retryable),
    requestBody: upload
      ? { required: true, content: binary }
      : body && { required: true, content: { 'application/json': { schema: reference('schemas', body) } } },
    responses: {
      [success!]: response
        ? { description: 'Success', content: content(response, contentType) }
        : download ? { description: 'The file', content: binary } : { description: 'Success, without a body' },
      ...Object.fromEntries(errors.map(status => [status, reference('responses', status)])),
      '5XX': failure ? { description: 'Unexpected failure', content: content(failure) } : reference('responses', '5XX')
    }
  }
}

const errorResponse = (description: string) => ({ description, content: content('Error') })

// Markdown. The API reference page shows it as its introduction.
const introduction = `Read and change the same projects and cards you see in Confetti. Every path starts with \`/api/v1\` and speaks JSON.

## Authentication

Create a token under [Account, API tokens](/account/tokens) and send it as a bearer token. A token never does more than your role.

\`\`\`bash
curl https://confetti.example.com/api/v1/projects \\
  -H "Authorization: Bearer $CONFETTI_TOKEN"
\`\`\`

An operation that lists only \`session\` under its security refuses API tokens.

## Safe retries

Send an \`Idempotency-Key\` header with a new unique value when you create a card, epic, task, reminder, comment, section, status, label or custom field. If the response gets lost, send the same request with the same key: you get the first response and nothing is created twice.

## Errors

Every error has an HTTP status and the same JSON object. Branch on \`error.code\`, since the English \`error.message\` can change.

\`\`\`json
${JSON.stringify({ error: { code: 'validation', message: 'Validation failed', details: [{ path: ['title'] }] } }, null, 2)}
\`\`\`
`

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
      description: introduction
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
