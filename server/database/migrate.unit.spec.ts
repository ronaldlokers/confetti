import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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

test('duplicate project prefixes stop the upgrade before it changes anything and are listed', async () => {
  const duplicateName = `confetti_migrate_dup_${randomUUID().replaceAll('-', '')}`
  const duplicateUrl = new URL(url.href)
  duplicateUrl.pathname = `/${duplicateName}`
  await admin.query(`CREATE DATABASE ${duplicateName}`)

  // A copy of the migrations up to the one before unique prefixes: the state of an older installation.
  const folder = mkdtempSync(join(tmpdir(), 'confetti-migrations-'))
  cpSync('server/database/migrations', folder, { recursive: true })
  const journalPath = join(folder, 'meta/_journal.json')
  const journal = JSON.parse(readFileSync(journalPath, 'utf8'))
  const uniqueIndex = journal.entries.findIndex((entry: { tag: string }) => entry.tag === '0018_unique_project_prefix')
  writeFileSync(journalPath, JSON.stringify({ ...journal, entries: journal.entries.slice(0, uniqueIndex) }))

  const client = new pg.Client({ connectionString: duplicateUrl.href })
  try {
    await runMigrations(duplicateUrl.href, folder)
    await client.connect()
    await client.query(`INSERT INTO "user" (id, name, email) VALUES ('a', 'A', 'a@example.com'), ('b', 'B', 'b@example.com')`)
    await client.query(`INSERT INTO project (owner_id, name, prefix) VALUES ('a', 'Alpha', 'CF'), ('b', 'Beta', 'CF'), ('b', 'Gamma', 'GA')`)

    const error = await runMigrations(duplicateUrl.href).catch((cause: unknown) => cause)
    // The startup log prints the failed query with this database error as its cause.
    expect((error as Error).cause).toMatchObject({ message: expect.stringMatching(/^Project prefixes must be unique.*: CF: \S+ \(Alpha\), \S+ \(Beta\)$/) })

    const { rows: indexes } = await client.query(`SELECT indexname FROM pg_indexes WHERE tablename = 'project' ORDER BY indexname`)
    expect(indexes.map(row => row.indexname)).toContain('project_owner_id_prefix_unique')
    expect(indexes.map(row => row.indexname)).not.toContain('project_prefix_unique')
    const { rows } = await client.query('SELECT count(*)::int AS count FROM drizzle.__drizzle_migrations')
    expect(rows[0].count).toBe(uniqueIndex)

    // After the documented fix the upgrade runs through.
    await client.query(`UPDATE project SET prefix = 'BE' WHERE name = 'Beta'`)
    await runMigrations(duplicateUrl.href)
    const { rows: after } = await client.query(`SELECT indexname FROM pg_indexes WHERE tablename = 'project'`)
    expect(after.map(row => row.indexname)).toContain('project_prefix_unique')
  } finally {
    await client.end()
    rmSync(folder, { recursive: true, force: true })
    await admin.query(`DROP DATABASE IF EXISTS ${duplicateName} WITH (FORCE)`)
  }
})
