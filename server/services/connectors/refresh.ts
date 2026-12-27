import type { Connector } from '#connectors'
import type { Database } from '#server/database'
import { ask } from '#server/services/connectors/connectors'
import { savePullRequest } from '#server/services/connectors/pull-requests'
import { connectorRefreshResultSchema } from '#shared/contracts/connectors'
import { readSecrets } from '#server/services/connectors/secrets'

// A service sends several messages about one change; waiting a little reads them once.
const SETTLE = 1_000
// More than this waiting means something is wrong; a later message names a dropped one again.
const MAX_WAITING = 500

type RefreshDatabase = Pick<Database, 'select' | 'transaction'>

// ponytail: in memory, so a restart loses what waits and each copy of the app has its own queue. The next event reads
// again. A stored queue once that is not enough.
const waiting = new Map<string, Set<string>>()
const running = new Map<string, Promise<void>>()

async function drain(database: RefreshDatabase, connector: Connector, targets: Set<string>) {
  await new Promise(resolve => setTimeout(resolve, SETTLE))
  // One at a time, so an older answer never overwrites a newer one. A target added meanwhile is visited too.
  for (const target of targets) {
    targets.delete(target)
    try {
      const secrets = await readSecrets(database, connector.id)
      const { pullRequests } = await ask(connector, connectorRefreshResultSchema, () => connector.refresh({ target, secrets }))
      for (const pullRequest of pullRequests ?? []) {
        await database.transaction(transaction => savePullRequest(transaction, connector, pullRequest))
      }
    } catch (error) {
      console.error(`Reading ${target} of connector ${connector.id} failed:`, error)
    }
  }
  running.delete(connector.id)
}

/** Reads the targets soon, without making the caller wait. */
export function queueRefresh(database: RefreshDatabase, connector: Connector, targets: string[]) {
  const set = waiting.get(connector.id) ?? new Set()
  waiting.set(connector.id, set)
  for (const target of targets) {
    if (set.size < MAX_WAITING) set.add(target)
  }
  if (!running.has(connector.id)) running.set(connector.id, drain(database, connector, set))
}

/** Settles once nothing of this connector waits. */
export const refreshed = (connectorId: string) => running.get(connectorId) ?? Promise.resolve()
