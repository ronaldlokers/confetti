import { and, eq, isNull } from 'drizzle-orm'

import { connectors, type Connector } from '#connectors'
import type { Database } from '#server/database'
import { connectedRepository } from '#server/database/schema/connected-repository'
import { project } from '#server/database/schema/project'
import { ask } from '#server/services/connectors/connectors'
import { savePullRequest } from '#server/services/connectors/pull-requests'
import { readSecrets } from '#server/services/connectors/secrets'
import { connectorSyncResultSchema } from '#shared/contracts/connectors'

type SyncDatabase = Pick<Database, 'select' | 'update' | 'transaction'>

const BACKFILL = 90 * 24 * 60 * 60_000
// The clocks of the two may differ a little.
const OVERLAP = 5 * 60_000
// More than any real repository needs; stops a connector that always names a next page.
const MAX_PAGES = 500

async function syncRepository(database: SyncDatabase, connector: Connector, { id, externalId, name, syncedAt }: typeof connectedRepository.$inferSelect) {
  const started = new Date()
  const save = (values: { syncedAt?: Date, syncFailed: boolean }) => database.update(connectedRepository).set(values).where(eq(connectedRepository.id, id))
  const since = new Date(syncedAt ? syncedAt.getTime() - OVERLAP : started.getTime() - BACKFILL).toISOString()
  // ponytail: a failed read starts over at the first page; store the cursor if a repository outgrows the service's rate limit.
  try {
    let cursor: string | undefined
    let pages = 0
    do {
      if (++pages > MAX_PAGES) throw new Error(`More than ${MAX_PAGES} pages`)
      const secrets = await readSecrets(database, connector.id)
      const page = await ask(connector, connectorSyncResultSchema, () => connector.sync({ repository: { id: externalId, name }, since, open: !syncedAt, cursor, secrets }))
      for (const pullRequest of page.pullRequests ?? []) {
        await database.transaction(transaction => savePullRequest(transaction, connector, pullRequest, { only: id, moves: syncedAt ? 'recent' : 'never' }))
      }
      cursor = page.next
    } while (cursor)
    await save({ syncedAt: started, syncFailed: false })
  } catch (error) {
    // `syncedAt` stays, so the next run reads the same again.
    console.error(`Reading the pull requests of ${name} failed:`, error)
    await save({ syncFailed: true })
  }
}

async function syncAll(database: SyncDatabase, onlyNew: boolean) {
  const rows = await database.select({ repository: connectedRepository }).from(connectedRepository)
    .innerJoin(project, eq(project.id, connectedRepository.projectId))
    .where(and(isNull(connectedRepository.disconnectedAt), isNull(project.archivedAt), onlyNew ? isNull(connectedRepository.syncedAt) : undefined))
    .orderBy(connectedRepository.connectedAt)
  for (const { repository } of rows) {
    const connector = connectors.find(connector => connector.id === repository.connectorId)
    if (connector) await syncRepository(database, connector, repository)
  }
}

// ponytail: one repository at a time in one queue per copy of the app; several copies read the same, which changes
// nothing. A stored queue once a run no longer fits in an hour.
let queue = Promise.resolve()

/** Reads the pull requests of the connected repositories: the backfill of new ones, and what changed in the others. */
export function queueSync(database: SyncDatabase, { onlyNew = false } = {}) {
  queue = queue.then(() => syncAll(database, onlyNew)).catch(error => console.error('Reading pull requests failed:', error))
  return queue
}

/** Settles once nothing waits. */
export const synced = () => queue
