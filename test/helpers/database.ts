/// <reference types="node" />
import { randomUUID } from 'node:crypto'

import { TransactionRollbackError } from 'drizzle-orm/errors'
import { afterAll } from 'vitest'

import { createDatabase, type Database } from '#server/database'

// The only place where a unit spec gets a database from (see eslint.config.mjs).

export type DatabaseTransaction = Parameters<Parameters<Database['transaction']>[0]>[0]

/** The URL of this worker's own database, set by test/use-run-database.ts. */
export const databaseUrl = process.env.CONFETTI_DATABASE_URL!

/** This worker's own migrated database. A spec that commits rows deletes them again, for the next file on this worker. */
export const database = createDatabase(databaseUrl)

const opened = [database]
afterAll(async () => {
  await Promise.all(opened.map(({ $client }) => $client.ended || $client.end()))
})

/** Runs `assertions` in a transaction that is always rolled back, so the test leaves no rows behind. */
export async function inRollbackTransaction(assertions: (transaction: DatabaseTransaction) => Promise<void>) {
  try {
    await database.transaction(async (transaction) => {
      await assertions(transaction)
      transaction.rollback()
    })
  } catch (error) {
    if (error instanceof TransactionRollbackError) return
    throw error
  }

  throw new Error('Test transaction was not rolled back')
}

/** An extra, empty database for a test that runs migrations itself. It is dropped with the databases of the run. */
export async function createScratchDatabase() {
  const url = new URL(databaseUrl)
  url.pathname += `_${randomUUID().slice(0, 8)}`
  await database.$client.query(`CREATE DATABASE "${url.pathname.slice(1)}"`)
  const scratch = createDatabase(url.href)
  opened.push(scratch)
  return { url: url.href, database: scratch }
}
