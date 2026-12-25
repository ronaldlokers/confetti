import { and, asc, desc, eq, inArray, isNotNull, isNull, or } from 'drizzle-orm'

import type { Database } from '#server/database'
import { connectedApp, connectedAppProject } from '#server/database/schema/connected-app'
import { oauthAccessToken, oauthClient, oauthConsent, oauthRefreshToken } from '#server/database/schema/oauth'
import { project } from '#server/database/schema/project'
import { projectMember } from '#server/database/schema/project-member'
import type { ApiToken } from '#server/services/tokens/personal-access-tokens'
import { tokenCapabilities } from '#shared/constants/project'

type Choice = { projectId: string, read: boolean, write: boolean }

/** How a person recognises an app. Its client id is the address of its metadata document, so the host is the one thing it cannot make up. */
export function appIdentity(clientId: string, name: string | null | undefined) {
  const { host } = new URL(clientId)
  return { name: name || host, host }
}

/** Takes back every token the app has for this person, so it cannot get a new one without asking. */
async function deleteGrants(database: Pick<Database, 'delete'>, userId: string, clientId: string) {
  for (const table of [oauthAccessToken, oauthRefreshToken, oauthConsent]) {
    await database.delete(table).where(and(eq(table.userId, userId), eq(table.clientId, clientId)))
  }
}

/** Stores what the app may do, in place of earlier choices. False, and nothing stored, when a choice goes beyond the person's role. */
export async function saveConnectedApp(database: Pick<Database, 'transaction'>, userId: string, clientId: string, projects: Choice[], canCreateProjects = false) {
  return database.transaction(async (transaction) => {
    const joined = await transaction.select({ projectId: project.id, role: projectMember.role }).from(project)
      .innerJoin(projectMember, and(eq(projectMember.projectId, project.id), eq(projectMember.userId, userId)))
      .where(inArray(project.id, projects.map(choice => choice.projectId)))
      .for('share', { of: project })
    const allowed = projects.every((choice) => {
      const role = joined.find(({ projectId }) => projectId === choice.projectId)?.role ?? null
      const { read, write } = tokenCapabilities(choice, role)
      return read === choice.read && write === choice.write
    })
    if (!allowed) return false

    // The update also returns the row and makes a second request wait for this one.
    // The time comes from this server, because it is compared with the issue time of access tokens.
    const createdAt = new Date()
    const [app] = await transaction.insert(connectedApp).values({ userId, clientId, createdAt, canCreateProjects })
      .onConflictDoUpdate({ target: [connectedApp.userId, connectedApp.clientId], set: { canCreateProjects } })
      .returning({ id: connectedApp.id, createdAt: connectedApp.createdAt })
    if (!app) throw new Error('Connected app was not returned after saving')
    // A request that was under way during a revoke may have left a refresh token behind. A new connection must not bring it back.
    if (app.createdAt.getTime() === createdAt.getTime()) await deleteGrants(transaction, userId, clientId)
    await transaction.delete(connectedAppProject).where(eq(connectedAppProject.connectedAppId, app.id))
    if (projects.length) {
      await transaction.insert(connectedAppProject)
        .values(projects.map(({ projectId, read, write }) => ({ connectedAppId: app.id, projectId, read, write })))
    }
    return true
  })
}

/**
 * What the app may do for this person now, in the form of an API token. `issuedAt` is when its access token was issued, in
 * whole seconds: a token from before the connection belongs to an earlier one that was revoked.
 */
export async function lookupConnectedApp(database: Pick<Database, 'select' | 'update'>, userId: string, clientId: string, issuedAt: number): Promise<ApiToken | undefined> {
  const [app] = await database.select().from(connectedApp)
    .where(and(eq(connectedApp.userId, userId), eq(connectedApp.clientId, clientId)))
  if (!app || issuedAt < Math.floor(app.createdAt.getTime() / 1000)) return undefined

  // The role is read on every request, so a changed role or lost access applies at once.
  const rows = await database.select({
    prefix: project.prefix, projectId: project.id, read: connectedAppProject.read, write: connectedAppProject.write, role: projectMember.role
  }).from(connectedAppProject)
    .innerJoin(project, eq(project.id, connectedAppProject.projectId))
    .innerJoin(projectMember, and(eq(projectMember.projectId, project.id), eq(projectMember.userId, userId)))
    .where(eq(connectedAppProject.connectedAppId, app.id))

  // At most once a minute, so a busy app does not write on every request.
  const now = new Date()
  if (!app.lastUsedAt || now.getTime() - app.lastUsedAt.getTime() >= 60_000) {
    await database.update(connectedApp).set({ lastUsedAt: now }).where(eq(connectedApp.id, app.id))
  }
  return {
    id: app.id,
    kind: 'app',
    ownerId: userId,
    canCreateProjects: app.canCreateProjects,
    projects: rows.map(({ role, ...scope }) => ({ ...scope, ...tokenCapabilities(scope, role) }))
  }
}

/** The projects a person can choose from on the consent page, with what the app may do in them now. */
export async function listConsentProjects(database: Pick<Database, 'select'>, userId: string, clientId: string) {
  const rows = await database.select({
    projectId: project.id,
    prefix: project.prefix,
    name: project.name,
    role: projectMember.role,
    read: connectedAppProject.read,
    write: connectedAppProject.write
  }).from(project)
    .innerJoin(projectMember, and(eq(projectMember.projectId, project.id), eq(projectMember.userId, userId)))
    .leftJoin(connectedApp, and(eq(connectedApp.userId, userId), eq(connectedApp.clientId, clientId)))
    .leftJoin(connectedAppProject, and(eq(connectedAppProject.connectedAppId, connectedApp.id), eq(connectedAppProject.projectId, project.id)))
    // An archived project is only there when the app already has it: leaving it out would take that access away unseen.
    .where(or(isNull(project.archivedAt), isNotNull(connectedAppProject.projectId)))
    .orderBy(asc(project.name), asc(project.id))
  return rows.map(({ read, write, ...row }) => ({ ...row, ...tokenCapabilities({ read: read ?? false, write: write ?? false }, row.role) }))
}

/** The apps a person connected, newest first, with what each can do now. */
export async function listConnectedApps(database: Pick<Database, 'select'>, userId: string) {
  const apps = await database.select({
    id: connectedApp.id,
    clientId: connectedApp.clientId,
    name: oauthClient.name,
    createdAt: connectedApp.createdAt,
    lastUsedAt: connectedApp.lastUsedAt,
    canCreateProjects: connectedApp.canCreateProjects
  }).from(connectedApp).innerJoin(oauthClient, eq(oauthClient.clientId, connectedApp.clientId))
    .where(eq(connectedApp.userId, userId))
    .orderBy(desc(connectedApp.createdAt), asc(connectedApp.id))

  const scopes = await database.select({
    connectedAppId: connectedAppProject.connectedAppId,
    projectId: project.id,
    prefix: project.prefix,
    name: project.name,
    read: connectedAppProject.read,
    write: connectedAppProject.write,
    role: projectMember.role
  }).from(connectedAppProject).innerJoin(project, eq(project.id, connectedAppProject.projectId))
    .leftJoin(projectMember, and(eq(projectMember.projectId, project.id), eq(projectMember.userId, userId)))
    .where(inArray(connectedAppProject.connectedAppId, apps.map(app => app.id)))
    .orderBy(asc(project.name), asc(project.id))

  // As with API tokens, `access` is what is left of `read` and `write` now, and a project the person left shows only its prefix.
  return apps.map(({ clientId, name, ...app }) => ({
    ...app,
    ...appIdentity(clientId, name),
    projects: scopes.filter(scope => scope.connectedAppId === app.id).map(({ connectedAppId: _, ...scope }) => ({
      ...scope, name: scope.role ? scope.name : null, access: tokenCapabilities(scope, scope.role)
    }))
  }))
}

/** Ends a connection of this person, refresh tokens included. False when they have no such connection. */
export async function revokeConnectedApp(database: Pick<Database, 'transaction'>, userId: string, id: string) {
  return database.transaction(async (transaction) => {
    const [app] = await transaction.delete(connectedApp).where(and(eq(connectedApp.id, id), eq(connectedApp.userId, userId)))
      .returning({ clientId: connectedApp.clientId })
    if (!app) return false
    await deleteGrants(transaction, userId, app.clientId)
    return true
  })
}
