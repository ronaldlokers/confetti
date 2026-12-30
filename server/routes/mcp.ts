import { createMcpHandler, fromJsonSchema, McpServer, type JsonSchemaType, type jsonSchemaValidator } from '@modelcontextprotocol/server'
import { defineEventHandler, serverFetch, useRuntimeConfig, type RequestEvent } from 'nuxt/server'
import { z } from 'zod'

import { inputFields, parameters, route } from '#server/openapi/document'
import { operations, requestSchemas } from '#server/openapi/operations'
import { apiError } from '#server/utils/api-error'
import { idempotencyKeyPattern } from '#server/utils/create-once'
import { issueCallKey, mcpCallHeader } from '#server/utils/mcp-call'
import { REACTION_EMOJI } from '#shared/constants/emoji'
import { cardKeySchema } from '#shared/contracts/card'
import { projectResponseSchema } from '#shared/contracts/project'

// Every tool is an operation of the REST API that accepts a token, under the same id. None permanently deletes a card.
const files = [
  'v1/projects/index.get.ts',
  'v1/projects/[id]/sections.get.ts',
  'v1/projects/[id]/statuses.get.ts',
  'v1/projects/[id]/labels/index.get.ts',
  'v1/projects/[id]/custom-fields/index.get.ts',
  'v1/projects/[id]/epics/index.get.ts',
  'v1/projects/[id]/members/index.get.ts',
  'v1/projects/[id]/past-sprints.get.ts',
  'v1/projects/[id]/cards/index.get.ts',
  'v1/projects/[id]/board/cards/index.get.ts',
  'v1/projects/[id]/cards/table.get.ts',
  'v1/projects/[id]/cards/search.get.ts',
  'v1/cards/[key].get.ts',
  'v1/cards/[key]/comments/index.get.ts',
  'v1/cards/[key]/events.get.ts',
  'v1/cards/[key]/links/index.get.ts',
  'v1/cards/[key]/pull-requests/index.get.ts',
  'v1/cards/[key]/reminders/index.get.ts',
  'v1/reminders/index.get.ts',
  'v1/cards/[key]/attachments/index.get.ts',
  'v1/cards/[key]/attachments/[attachmentId].delete.ts',
  'v1/projects/[id]/cards/index.post.ts',
  'v1/projects/[id]/epics/index.post.ts',
  'v1/cards/[key]/tasks/index.post.ts',
  'v1/cards/[key].patch.ts',
  'v1/cards/[key]/position.patch.ts',
  'v1/projects/[id]/backlog/cards.patch.ts',
  'v1/cards/[key]/epic.patch.ts',
  'v1/cards/[key]/labels/[labelId].put.ts',
  'v1/cards/[key]/labels/[labelId].delete.ts',
  'v1/cards/[key]/comments/index.post.ts',
  'v1/cards/[key]/comments/[commentId].patch.ts',
  'v1/cards/[key]/links/index.post.ts',
  'v1/cards/[key]/links/[linkId].delete.ts',
  'v1/cards/[key]/pull-requests/index.post.ts',
  'v1/cards/[key]/pull-requests/[pullRequestId].delete.ts',
  'v1/cards/[key]/reminders/index.post.ts',
  'v1/cards/[key]/reminders/[reminderId].patch.ts',
  'v1/cards/[key]/reminders/[reminderId].delete.ts',
  'v1/cards/[key]/reminders/[reminderId]/complete.post.ts',
  'v1/cards/[key]/reminders/[reminderId]/snooze.post.ts',
  'v1/projects/index.post.ts',
  'v1/projects/[id].get.ts',
  'v1/projects/[id]/overview.get.ts',
  'v1/projects/[id]/timeline.get.ts',
  'v1/projects/[id]/estimates.get.ts',
  'v1/projects/[id].patch.ts',
  'v1/projects/[id]/mode.patch.ts',
  'v1/projects/[id]/board.patch.ts',
  'v1/projects/[id]/archive.post.ts',
  'v1/projects/[id]/restore.post.ts',
  'v1/projects/[id]/sections.post.ts',
  'v1/projects/[id]/sections/[key].patch.ts',
  'v1/projects/[id]/sections/[key].delete.ts',
  'v1/projects/[id]/sections/[key]/position.patch.ts',
  'v1/projects/[id]/sections/[key]/type.patch.ts',
  'v1/projects/[id]/sections/[key]/start.post.ts',
  'v1/projects/[id]/sections/[key]/complete.post.ts',
  'v1/projects/[id]/statuses.post.ts',
  'v1/projects/[id]/statuses/[statusId].patch.ts',
  'v1/projects/[id]/statuses/[statusId].delete.ts',
  'v1/projects/[id]/statuses/order.put.ts',
  'v1/projects/[id]/custom-fields/index.post.ts',
  'v1/projects/[id]/custom-fields/[fieldId].patch.ts',
  'v1/projects/[id]/custom-fields/order.put.ts',
  'v1/projects/[id]/labels/index.post.ts',
  'v1/projects/[id]/labels/[labelId].patch.ts',
  'v1/projects/[id]/repositories/index.get.ts',
  'v1/projects/[id]/repositories/[repositoryId].delete.ts',
  'v1/cards/[key]/tasks/position.patch.ts',
  'v1/cards/[key]/archive.post.ts',
  'v1/cards/[key]/restore.post.ts',
  'v1/cards/[key]/watch.put.ts',
  'v1/cards/[key]/watch.delete.ts',
  'v1/cards/[key]/comments/[commentId].delete.ts',
  'v1/cards/[key]/comments/[commentId]/reactions/[emoji].put.ts',
  'v1/cards/[key]/comments/[commentId]/reactions/[emoji].delete.ts',
  'v1/notifications/index.get.ts',
  'v1/notifications/read.post.ts',
  'v1/notifications/[id]/read.put.ts',
  'v1/notifications/[id]/read.delete.ts'
]

const instructions = 'Read and change projects and cards in Confetti, a project-management app. A card key is the project prefix and a number, such as CF-42. '
  + 'Start with listProjects to see which projects you can read. The tools that change something are only there when you may write to a project or create one. '
  + 'No tool permanently deletes a card: archive it instead. '
  + 'An error is a JSON object: branch on `error.code`.'

const uuid = projectResponseSchema.shape.id
const sectionKey = z.string().regex(/^[a-z0-9-]{1,36}$/i)
const reaction = z.string().refine(emoji => REACTION_EMOJI.has(emoji))

// The REST route validates the input, so invalid input gets the same error as over REST.
const unchecked: jsonSchemaValidator = { getValidator: () => input => ({ valid: true, data: input as never, errorMessage: undefined }) }

const projectInput = { type: 'string', description: 'The project prefix, such as `CF`, or the project id.' }
const retryKey = {
  name: 'idempotencyKey',
  required: true,
  description: 'A new unique value, such as a UUID, for each item you create. If a call fails without an answer, repeat it with the same value: nothing is created twice.',
  schema: { type: 'string', minLength: 1, maxLength: 255 } as Record<string, unknown>
}
// Query strings can only hold these as text.
const flags = ['archived', 'links']

const tools = files.map((file) => {
  const { id, summary, description, query, body, retryable } = operations[file]!
  const { method, path } = route(file)
  const fields = [
    ...parameters(path, query).map(parameter => parameter.name === 'emoji' ? { ...parameter, description: 'One emoji.' } : parameter),
    ...body ? inputFields(requestSchemas[body] as z.ZodObject | z.ZodDiscriminatedUnion) : [],
    ...retryable ? [retryKey] : []
  ].map(({ name, required, description, schema }) => {
    // The `id` of a project route is its project; a notification has an `id` of its own.
    const isProject = name === 'project' || (name === 'id' && path.includes('/projects/{id}'))
    return {
      name: isProject ? 'project' : name,
      required,
      schema: isProject ? projectInput : { ...flags.includes(name) ? { type: 'boolean' } : schema, description: description ?? schema.description }
    }
  })
  const inputSchema = fromJsonSchema<Record<string, unknown> | undefined>({
    type: 'object',
    properties: Object.fromEntries(fields.map(({ name, schema }) => [name, schema])),
    required: fields.filter(({ required }) => required).map(({ name }) => name),
    additionalProperties: false
  } as JsonSchemaType, unchecked)
  const readOnly = method === 'get'
  // Adding something destroys nothing. Without this hint a client assumes that every write may.
  const annotations = { readOnlyHint: readOnly, ...!readOnly && { destructiveHint: !['post', 'put'].includes(method) } }
  return {
    name: id, method, path, readOnly, retryable, query: Object.keys(query?.shape ?? {}),
    config: { title: summary, description: [summary, description].filter(Boolean).join('. '), inputSchema, annotations }
  }
})

/** The REST request of a call. Throws the error REST would give for a project or card that cannot exist. */
function restRequest(event: RequestEvent, { method, path, readOnly, retryable, query }: typeof tools[number], input: Record<string, unknown>) {
  const rest = new Map(Object.entries(input))
  const take = (name: string) => {
    const value = rest.get(name)
    rest.delete(name)
    return value
  }
  const projectId = () => {
    const project = take('project')
    if (typeof project !== 'string') throw apiError(400, 'Give `project`: a project prefix or id')
    if (uuid.safeParse(project).success) return project
    const scope = event.context.apiToken!.projects.find(({ prefix }) => prefix === project.toUpperCase())
    if (!scope) throw apiError(404, 'You have no access to a project with this prefix or id')
    return scope.projectId
  }
  // What goes into the path is checked here, so no value can reach another route.
  const segment = (before: string, name: string) => {
    if (name === 'id' && before === 'projects') return projectId()
    const [schema, expected] = before === 'sections'
      ? [sectionKey, 'a section key: inbox, refined, ready or a UUID']
      : name === 'key'
        ? [cardKeySchema, 'a card key such as CF-42']
        : name === 'emoji' ? [reaction, 'one of the reaction emoji'] : [uuid, 'a UUID']
    const parsed = schema.safeParse(take(name))
    if (!parsed.success) throw apiError(400, `Give \`${name}\`: ${expected}`)
    return encodeURIComponent(parsed.data)
  }
  const resolved = path.replace(/([\w-]+)\/\{(\w+)\}/g, (_, before: string, name: string) => `${before}/${segment(before, name)}`)

  // A filter takes a prefix too.
  if (query.includes('project') && rest.has('project')) rest.set('project', projectId())

  const search = new URLSearchParams()
  for (const [name, value] of readOnly ? rest : query.map(name => [name, take(name)] as const)) {
    // Every flag is off unless it is 'true'.
    if (value === false || value === null || value === undefined) continue
    for (const item of [value].flat()) search.append(name, String(item))
  }

  // In process, with the token of this request: scopes, validation and serialization stay in the REST route.
  const forwardHeaders = ['authorization']
  if (!readOnly) {
    const headers: Record<string, string> = { 'content-type': 'application/json' }
    if (retryable) {
      const key = take('idempotencyKey')
      if (typeof key !== 'string' || !idempotencyKeyPattern.test(key)) {
        throw apiError(400, 'Give `idempotencyKey`: a unique value of 1 to 255 ASCII characters without spaces')
      }
      headers['idempotency-key'] = key
    }
    return { target: `${resolved}?${search}`, init: { method: method.toUpperCase(), headers, body: JSON.stringify(Object.fromEntries(rest)), forwardHeaders } }
  }

  return { target: `${resolved}?${search}`, init: { forwardHeaders } }
}

function createServer(event: RequestEvent) {
  const server = new McpServer(
    { name: 'confetti', title: 'Confetti', version: useRuntimeConfig().public.version },
    { instructions, capabilities: { tools: { listChanged: false } } }
  )
  // The scopes already follow the role: a Viewer never has one that writes.
  const { projects, canCreateProjects } = event.context.apiToken!
  // A client may not read the list again after it created its first project, so the other write tools are there from the start.
  const canWrite = canCreateProjects || projects.some(({ write }) => write)
  for (const tool of tools) {
    if (!tool.readOnly && !canWrite) continue
    if (tool.name === 'createProject' && !canCreateProjects) continue
    server.registerTool(tool.name, tool.config, async (input) => {
      let request
      try {
        request = restRequest(event, tool, input ?? {})
      } catch (error) {
        return { isError: true, content: [{ type: 'text', text: JSON.stringify((error as ReturnType<typeof apiError>).data) }] }
      }
      const response = await serverFetch(event, request.target, event.context.signedInWithOAuth
        // The REST API refuses OAuth tokens, so this call carries a key that works once.
        ? { ...request.init, headers: { ...request.init.headers, [mcpCallHeader]: issueCallKey(event.context.apiToken!) }, forwardHeaders: false }
        : request.init)
      // A 204 has no body; every tool answers with JSON.
      return { isError: !response.ok, content: [{ type: 'text', text: await response.text() || '{}' }] }
    })
  }
  return server
}

export default defineEventHandler((event) => {
  // Only an API or OAuth token: a browser session never gives access here.
  if (!event.context.apiToken) throw apiError(401, 'Unauthorized')

  // The tools only change with the access of the token, which every request reads again, so there is nothing to subscribe to.
  return createMcpHandler(() => createServer(event), { maxSubscriptions: 0 }).fetch(event.req)
})
