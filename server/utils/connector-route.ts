import { env } from 'node:process'

import { createError, getRouterParam, readValidatedBody, type RequestEvent } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { requireAdmin } from '#server/services/admin/administrators'
import { ConnectorError, connectorPage, findConnector, runConnectorAction, type ConnectorContext } from '#server/services/connectors/connectors'
import { ArchivedProjectError } from '#server/services/projects/archive-project'
import { requireProjectRole } from '#server/services/projects/project-access'
import { requireAdminUser } from '#server/utils/admin-route'
import { apiError } from '#server/utils/api-error'
import { createState } from '#server/utils/connector-state'
import { requireUser } from '#server/utils/require-user'
import { roleAllows } from '#shared/constants/project'
import { connectorActionInputSchema, connectorActionNameSchema, type ConnectorActionResponse, type ConnectorPageResponse } from '#shared/contracts/connectors'
import { projectResponseSchema } from '#shared/contracts/project'

type Person = { id: string, name: string }

export const publicUrl = (event: RequestEvent) => new URL(env.CONFETTI_URL || event.url).origin

const base = (event: RequestEvent, user: Person) => ({
  // ponytail: the only language Confetti has; the person's own once there are more.
  locale: 'en',
  publicUrl: publicUrl(event),
  user: { id: user.id, name: user.name }
})

const adminContext = (event: RequestEvent, user: Person): ConnectorContext => ({ ...base(event, user), scope: 'admin', canEdit: true, project: null })

/** Undefined for someone outside the project. Throws when `change` is asked and the person may not. */
async function projectContext(event: RequestEvent, user: Person, projectId: string, change: boolean): Promise<ConnectorContext | undefined> {
  const project = await requireProjectRole(useDatabase(), user.id, { id: projectId }, change ? 'owner' : 'viewer')
  if (!project) return undefined
  if (change && project.archivedAt) throw new ArchivedProjectError()
  return {
    ...base(event, user),
    scope: 'project',
    canEdit: roleAllows(project.role, 'owner') && !project.archivedAt,
    project: { id: project.id, key: project.prefix, name: project.name }
  }
}

export async function requireAdminConnector(event: RequestEvent) {
  const user = await requireAdminUser(event)
  return { user, context: adminContext(event, user) }
}

export async function requireProjectConnector(event: RequestEvent, change: boolean) {
  const user = await requireUser(event, 'session')
  const id = projectResponseSchema.shape.id.safeParse(getRouterParam(event, 'id'))
  const context = id.success ? await projectContext(event, user, id.data, change) : undefined
  if (!context) throw apiError(404, 'Project not found')
  return { user, context }
}

/** Someone who comes back from another site: they may have lost the role in the meantime. Throws when they did. */
export async function returningContext(event: RequestEvent, user: Person, projectId: string | null) {
  if (projectId) return projectContext(event, user, projectId, true)
  await requireAdmin(useDatabase(), user.id)
  return adminContext(event, user)
}

/** What goes wrong in a connector is logged; the caller only learns that it failed. */
export async function connectorAnswer<T>(work: Promise<T>) {
  try {
    return await work
  } catch (error) {
    if (!(error instanceof ConnectorError)) throw error
    throw error.reason === 'not_found' ? apiError(404, error.message) : createError({ statusCode: 502, statusMessage: error.message, message: error.message })
  }
}

export async function answerConnectorPage(event: RequestEvent, context: ConnectorContext): Promise<ConnectorPageResponse> {
  const id = getRouterParam(event, 'connector')!
  event.res.headers.set('Cache-Control', 'no-store')
  const page = await connectorAnswer(connectorPage(useDatabase(), id, context))
  return { ...page, name: findConnector(id).name, canEdit: context.canEdit }
}

export async function answerConnectorAction(event: RequestEvent, user: Person, context: ConnectorContext): Promise<ConnectorActionResponse> {
  const connectorId = getRouterParam(event, 'connector')!
  const action = connectorActionNameSchema.safeParse(getRouterParam(event, 'action'))
  if (!action.success) throw apiError(404, 'Action not found')
  const input = await readValidatedBody(event, connectorActionInputSchema)
  const state = createState({ connectorId, scope: context.scope, projectId: context.project?.id ?? null, userId: user.id })
  return connectorAnswer(runConnectorAction(useDatabase(), connectorId, context, { ...input, action: action.data, state }))
}
