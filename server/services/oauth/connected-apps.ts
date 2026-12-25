import { and, asc, eq, inArray, isNotNull, isNull, or } from 'drizzle-orm'

import type { Database } from '#server/database'
import { connectedApp, connectedAppProject } from '#server/database/schema/connected-app'
import { project } from '#server/database/schema/project'
import { projectMember } from '#server/database/schema/project-member'
import type { lookupToken } from '#server/services/tokens/personal-access-tokens'
import { tokenCapabilities } from '#shared/constants/project'

type Choice = { projectId: string, read: boolean, write: boolean }

/** Stores what the app may do, in place of earlier choices. False, and nothing stored, when a choice goes beyond the person's role. */
export async function saveConnectedApp(database: Pick<Database, 'transaction'>, userId: string, clientId: string, projects: Choice[]) {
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

    // The update changes nothing, but it returns the row and makes a second request wait for this one.
    const [app] = await transaction.insert(connectedApp).values({ userId, clientId })
      .onConflictDoUpdate({ target: [connectedApp.userId, connectedApp.clientId], set: { clientId } })
      .returning({ id: connectedApp.id })
    if (!app) throw new Error('Connected app was not returned after saving')
    await transaction.delete(connectedAppProject).where(eq(connectedAppProject.connectedAppId, app.id))
    await transaction.insert(connectedAppProject)
      .values(projects.map(({ projectId, read, write }) => ({ connectedAppId: app.id, projectId, read, write })))
    return true
  })
}

/** What the app may do for this person now, in the form of an API token. */
export async function lookupConnectedApp(database: Pick<Database, 'select' | 'update'>, userId: string, clientId: string): ReturnType<typeof lookupToken> {
  const [app] = await database.select().from(connectedApp)
    .where(and(eq(connectedApp.userId, userId), eq(connectedApp.clientId, clientId)))
  if (!app) return undefined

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
    ownerId: userId,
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
