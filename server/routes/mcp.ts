import { createMcpHandler, fromJsonSchema, McpServer, type JsonSchemaType, type jsonSchemaValidator } from '@modelcontextprotocol/server'
import { defineEventHandler, serverFetch, useRuntimeConfig, type RequestEvent } from 'nuxt/server'

import { parameters, route } from '#server/openapi/document'
import { operations } from '#server/openapi/operations'
import { apiError } from '#server/utils/api-error'
import { cardKeySchema } from '#shared/contracts/card'
import { projectResponseSchema } from '#shared/contracts/project'

// Every tool is a GET operation of the REST API that accepts a token, under the same id.
const files = [
  'v1/projects/index.get.ts',
  'v1/projects/[id]/sections.get.ts',
  'v1/projects/[id]/statuses.get.ts',
  'v1/projects/[id]/labels/index.get.ts',
  'v1/projects/[id]/epics/index.get.ts',
  'v1/projects/[id]/members/index.get.ts',
  'v1/projects/[id]/past-sprints.get.ts',
  'v1/projects/[id]/cards/index.get.ts',
  'v1/projects/[id]/board/cards/index.get.ts',
  'v1/projects/[id]/cards/search.get.ts',
  'v1/cards/[key].get.ts',
  'v1/cards/[key]/comments/index.get.ts',
  'v1/cards/[key]/events.get.ts',
  'v1/cards/[key]/links/index.get.ts'
]

const instructions = 'Read projects and cards in Confetti, a project-management app. A card key is the project prefix and a number, such as CF-42. '
  + 'Start with listProjects to see which projects you can read. An error is a JSON object: branch on `error.code`.'

// The REST route validates the input, so invalid input gets the same error as over REST.
const unchecked: jsonSchemaValidator = { getValidator: () => input => ({ valid: true, data: input as never, errorMessage: undefined }) }

const project = { type: 'string', description: 'The project prefix, such as `CF`, or the project id.' }
// Query strings can only hold these as text.
const flags = ['archived', 'links']

const tools = files.map((file) => {
  const { id, summary, description, query } = operations[file]!
  const { path } = route(file)
  const fields = parameters(path, query).map(({ name, required, description, schema }) => ({
    name: name === 'id' ? 'project' : name,
    required,
    schema: name === 'id' ? project : { ...flags.includes(name) ? { type: 'boolean' } : schema, description: description ?? schema.description }
  }))
  const inputSchema = fromJsonSchema<Record<string, unknown> | undefined>({
    type: 'object',
    properties: Object.fromEntries(fields.map(({ name, schema }) => [name, schema])),
    required: fields.filter(({ required }) => required).map(({ name }) => name),
    additionalProperties: false
  } as JsonSchemaType, unchecked)
  return { name: id, path, config: { title: summary, description: [summary, description].filter(Boolean).join('. '), inputSchema, annotations: { readOnlyHint: true } } }
})

/** The REST path of a call. Throws the error REST would give for a project or card that cannot exist. */
function resourcePath(event: RequestEvent, path: string, input: Record<string, unknown>) {
  const { project, key, ...query } = input
  const resolved = path.replace('{id}', () => {
    if (typeof project !== 'string') throw apiError(400, 'Give `project`: a project prefix or id')
    if (projectResponseSchema.shape.id.safeParse(project).success) return project
    const scope = event.context.apiToken!.projects.find(({ prefix }) => prefix === project.toUpperCase())
    if (!scope) throw apiError(404, 'This token has no project with this prefix or id')
    return scope.projectId
  }).replace('{key}', () => {
    const parsed = cardKeySchema.safeParse(key)
    if (!parsed.success) throw apiError(400, 'Give `key`: a card key such as CF-42')
    return parsed.data
  })

  const search = new URLSearchParams()
  for (const [name, value] of Object.entries(query)) {
    // Every flag is off unless it is 'true'.
    if (value === false || value === null || value === undefined) continue
    for (const item of [value].flat()) search.append(name, String(item))
  }
  return `${resolved}?${search}`
}

function createServer(event: RequestEvent) {
  const server = new McpServer(
    { name: 'confetti', title: 'Confetti', version: useRuntimeConfig().public.version },
    { instructions, capabilities: { tools: { listChanged: false } } }
  )
  for (const { name, path, config } of tools) {
    server.registerTool(name, config, async (input) => {
      let target
      try {
        target = resourcePath(event, path, input ?? {})
      } catch (error) {
        return { isError: true, content: [{ type: 'text', text: JSON.stringify((error as ReturnType<typeof apiError>).data) }] }
      }
      // In process, with the token of this request: scopes, validation and serialization stay in the REST route.
      const response = await serverFetch(event, target, { forwardHeaders: ['authorization'] })
      return { isError: !response.ok, content: [{ type: 'text', text: await response.text() }] }
    })
  }
  return server
}

export default defineEventHandler((event) => {
  // Only tokens: a browser session never gives access here.
  if (!event.context.apiToken) throw apiError(401, 'Unauthorized')

  // The tools never change while Confetti runs, so there is nothing to subscribe to.
  return createMcpHandler(() => createServer(event), { maxSubscriptions: 0 }).fetch(event.req)
})
