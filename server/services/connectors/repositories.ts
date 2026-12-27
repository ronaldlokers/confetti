import { and, asc, eq, isNotNull, isNull, inArray } from 'drizzle-orm'

import type { Database } from '#server/database'
import { user } from '#server/database/schema/auth'
import { connectedRepository } from '#server/database/schema/connected-repository'
import { assertProjectNotArchived } from '#server/services/projects/archive-project'
import { requireProjectRole } from '#server/services/projects/project-access'
import type { ConnectorRepository, ConnectorRepositoryChanges } from '#shared/contracts/connectors'

const connected = (projectId: string) => and(eq(connectedRepository.projectId, projectId), isNull(connectedRepository.disconnectedAt))

const selectRepositories = (database: Pick<Database, 'select'>) => database.select({
  id: connectedRepository.id,
  externalId: connectedRepository.externalId,
  connector: connectedRepository.connectorId,
  name: connectedRepository.name,
  url: connectedRepository.url,
  connectedAt: connectedRepository.connectedAt,
  connectedBy: user.name
}).from(connectedRepository).leftJoin(user, eq(user.id, connectedRepository.connectedById))

/** What a connector gets to know: its own repositories in the project, by the service's ids. */
export async function connectorRepositories(database: Pick<Database, 'select'>, connectorId: string, projectId: string): Promise<ConnectorRepository[]> {
  const rows = await database.select({
    id: connectedRepository.externalId,
    name: connectedRepository.name,
    url: connectedRepository.url,
    connectedAt: connectedRepository.connectedAt,
    connectedBy: user.name,
    syncedAt: connectedRepository.syncedAt,
    syncFailed: connectedRepository.syncFailed
  }).from(connectedRepository).leftJoin(user, eq(user.id, connectedRepository.connectedById))
    .where(and(connected(projectId), eq(connectedRepository.connectorId, connectorId)))
    .orderBy(asc(connectedRepository.name), asc(connectedRepository.id))
  return rows.map(({ connectedAt, syncedAt, ...row }) => ({ ...row, connectedAt: connectedAt.toISOString(), syncedAt: syncedAt?.toISOString() ?? null }))
}

/** Saves what a connector answered. Without a project, from the admin page, `disconnect: 'all'` covers every project. */
export async function changeRepositories(
  transaction: Pick<Database, 'insert' | 'update'>, connectorId: string, projectId: string | null, userId: string, { connect = [], disconnect = [] }: ConnectorRepositoryChanges
) {
  if (!projectId && (connect.length || disconnect !== 'all')) throw new Error('Repositories are connected and disconnected in a project')
  if (disconnect.length) {
    await transaction.update(connectedRepository).set({ disconnectedAt: new Date() }).where(and(
      eq(connectedRepository.connectorId, connectorId),
      isNull(connectedRepository.disconnectedAt),
      projectId ? eq(connectedRepository.projectId, projectId) : undefined,
      disconnect === 'all' ? undefined : inArray(connectedRepository.externalId, disconnect)
    ))
  }
  for (const { id, name, url } of connect) {
    const values = { name, url, connectedById: userId, connectedAt: new Date(), disconnectedAt: null, syncedAt: null, syncFailed: false }
    // One that is connected already keeps who connected it, and when.
    await transaction.insert(connectedRepository).values({ connectorId, projectId: projectId!, externalId: id, ...values }).onConflictDoUpdate({
      target: [connectedRepository.projectId, connectedRepository.connectorId, connectedRepository.externalId],
      set: values,
      setWhere: isNotNull(connectedRepository.disconnectedAt)
    })
  }
}

/** For repositories the connector itself lost access to. */
export async function disconnectEverywhere(transaction: Pick<Database, 'update'>, connectorId: string, externalIds: string[]) {
  await transaction.update(connectedRepository).set({ disconnectedAt: new Date() }).where(and(
    eq(connectedRepository.connectorId, connectorId),
    isNull(connectedRepository.disconnectedAt),
    inArray(connectedRepository.externalId, externalIds)
  ))
}

/** The connected repositories of a project, for every member. Undefined for someone outside it. */
export async function listRepositories(database: Pick<Database, 'select'>, actorId: string, projectId: string) {
  if (!await requireProjectRole(database, actorId, { id: projectId }, 'viewer')) return undefined
  const rows = await selectRepositories(database).where(connected(projectId)).orderBy(asc(connectedRepository.name), asc(connectedRepository.id))
  return rows.map(({ externalId, connectedAt, ...row }) => ({ ...row, connectedAt: connectedAt.toISOString() }))
}

/** For Owners. False when the project or a connected repository with this id is not there. */
export async function disconnectRepository(database: Pick<Database, 'transaction'>, actorId: string, projectId: string, id: string) {
  return database.transaction(async (transaction) => {
    if (!await requireProjectRole(transaction, actorId, { id: projectId }, 'owner')) return false
    await assertProjectNotArchived(transaction, projectId)
    const changed = await transaction.update(connectedRepository).set({ disconnectedAt: new Date() })
      .where(and(connected(projectId), eq(connectedRepository.id, id)))
      .returning({ id: connectedRepository.id })
    return changed.length > 0
  })
}

/** Whether any project still uses this repository of the connector. */
export async function isConnected(database: Pick<Database, 'select'>, connectorId: string, externalId: string) {
  const [found] = await database.select({ id: connectedRepository.id }).from(connectedRepository).where(and(
    eq(connectedRepository.connectorId, connectorId), eq(connectedRepository.externalId, externalId), isNull(connectedRepository.disconnectedAt)
  )).limit(1)
  return !!found
}
