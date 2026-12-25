import { expect, test } from 'vitest'

import { database, databaseUrl } from './helpers/database'
import { findAbandoned } from './run-databases'

test('only the databases of a killed run count as abandoned', async () => {
  // This spec's own run is an active one: its global setup holds the connections that carry its name.
  const active = new URL(databaseUrl).pathname.slice(1)
  const killed = 'confetti_run_000000000000_1'

  expect(await findAbandoned(database.$client, [active, killed, 'confetti', 'confetti_test'])).toEqual([killed])
})
