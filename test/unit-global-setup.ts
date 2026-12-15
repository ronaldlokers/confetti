/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'

import { runMigrations } from '../server/database/migrate'

// Brings the test database up to date before the unit tests, so a fresh clone needs no separate migrate step.
// The e2e server migrates it the same way when it starts.
export default async function setup() {
  await runMigrations(parseEnv(readFileSync('.env.test', 'utf8')).CONFETTI_DATABASE_URL!)
}
