import { readFileSync } from 'node:fs'
import { env } from 'node:process'
import { randomUUID } from 'node:crypto'
import pg from 'pg'
import { afterAll, beforeAll, expect, test } from 'vitest'

import { runMigrations } from './migrate'

// A throwaway database, so the migrations run from scratch without touching confetti_test.
const admin = new pg.Client({ connectionString: env.CONFETTI_DATABASE_URL })
const name = `confetti_migrate_${randomUUID().replaceAll('-', '')}`
const url = new URL(env.CONFETTI_DATABASE_URL!)
url.pathname = `/${name}`

beforeAll(async () => {
  await admin.connect()
  await admin.query(`CREATE DATABASE ${name}`)
})

afterAll(async () => {
  await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`)
  await admin.end()
})

test('two starters migrating at once apply every migration once', async () => {
  await Promise.all([runMigrations(url.href), runMigrations(url.href)])

  const journal = JSON.parse(readFileSync('server/database/migrations/meta/_journal.json', 'utf8'))
  const client = new pg.Client({ connectionString: url.href })
  await client.connect()
  const { rows } = await client.query('SELECT count(*)::int AS count FROM drizzle.__drizzle_migrations')
  await client.end()

  expect(rows[0].count).toBe(journal.entries.length)
})
