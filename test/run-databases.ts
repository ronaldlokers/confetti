/// <reference types="node" />
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'

import pg from 'pg'

import { runMigrations } from '../server/database/migrate'

declare module 'vitest' {
  export interface ProvidedContext {
    // One database per worker, or a single one that every worker shares. See test/use-run-database.ts.
    databaseUrls: string[]
  }
}

/**
 * Creates migrated databases that belong to this test run only, so no other run and no earlier run can touch them.
 * confetti_test itself stays empty: it is only the database to connect to while creating the others.
 */
export async function createRunDatabases(count: number) {
  const baseUrl = parseEnv(readFileSync('.env.test', 'utf8')).CONFETTI_DATABASE_URL ?? ''
  if (!URL.canParse(baseUrl) || new URL(baseUrl).pathname !== '/confetti_test') {
    throw new Error('Tests require the confetti_test database')
  }

  // Every database of the run starts with this name, and so do the connections of this pool. They stay open for
  // the whole run (no idle timeout), which tells other runs that these databases are still in use.
  const run = `confetti_run_${randomBytes(6).toString('hex')}`
  const pool = new pg.Pool({ connectionString: baseUrl, application_name: run, max: 8, idleTimeoutMillis: 0 })
  const dropAll = (names: string[]) => Promise.all(names.map(name => pool.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`)))

  async function drop() {
    try {
      const { rows } = await pool.query<{ datname: string }>('SELECT datname FROM pg_database WHERE starts_with(datname, $1)', [run])
      await dropAll(rows.map(row => row.datname))
    } finally {
      await pool.end()
    }
  }

  try {
    await dropAbandoned(pool, dropAll)

    const urlOf = (name: string) => Object.assign(new URL(baseUrl), { pathname: `/${name}` }).href
    const template = `${run}_template`
    await pool.query(`CREATE DATABASE "${template}"`)
    await runMigrations(urlOf(template))
    const names = Array.from({ length: count }, (_, index) => `${run}_${index + 1}`)
    // WAL_LOG copies this small template without the checkpoints that FILE_COPY forces.
    await Promise.all(names.map(name => pool.query(`CREATE DATABASE "${name}" TEMPLATE "${template}" STRATEGY WAL_LOG`)))
    return { urls: names.map(urlOf), drop }
  } catch (error) {
    await drop()
    throw error
  }
}

/** Picks the databases of runs that were killed before they could drop them: no connection carries their name anymore. */
export async function findAbandoned(client: Pick<pg.ClientBase, 'query'>, databases: string[]) {
  // Not called datname: pg_stat_activity has a column of that name, which would win inside the subquery.
  const { rows } = await client.query<{ candidate: string }>(`
    SELECT candidate FROM unnest($1::text[]) candidate
    WHERE candidate ~ '^confetti_run_[0-9a-f]{12}_'
      AND NOT EXISTS (SELECT 1 FROM pg_stat_activity WHERE application_name = left(candidate, 25))`, [databases])
  return rows.map(row => row.candidate)
}

async function dropAbandoned(pool: pg.Pool, dropAll: (names: string[]) => Promise<unknown>) {
  const client = await pool.connect()
  try {
    // One run at a time, so two starting together do not drop the same database.
    await client.query(`SELECT pg_advisory_lock(hashtext('confetti:abandoned-test-runs'))`)
    const { rows } = await client.query<{ datname: string }>('SELECT datname FROM pg_database')
    await dropAll(await findAbandoned(client, rows.map(row => row.datname)))
    await client.query(`SELECT pg_advisory_unlock(hashtext('confetti:abandoned-test-runs'))`)
  } finally {
    client.release()
  }
}
