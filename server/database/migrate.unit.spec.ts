import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'

import { createScratchDatabase } from '~~/test/helpers/database'
import { runMigrations } from './migrate'

test('two starters migrating at once apply every migration once', async () => {
  const { url, database } = await createScratchDatabase()
  await Promise.all([runMigrations(url), runMigrations(url)])

  const journal = JSON.parse(readFileSync('server/database/migrations/meta/_journal.json', 'utf8'))
  const { rows } = await database.$client.query('SELECT count(*)::int AS count FROM drizzle.__drizzle_migrations')

  expect(rows[0].count).toBe(journal.entries.length)
})

test('duplicate project prefixes stop the upgrade before it changes anything and are listed', async () => {
  const { url, database } = await createScratchDatabase()
  const client = database.$client

  // A copy of the migrations up to the one before unique prefixes: the state of an older installation.
  const folder = mkdtempSync(join(tmpdir(), 'confetti-migrations-'))
  cpSync('server/database/migrations', folder, { recursive: true })
  const journalPath = join(folder, 'meta/_journal.json')
  const journal = JSON.parse(readFileSync(journalPath, 'utf8'))
  const uniqueIndex = journal.entries.findIndex((entry: { tag: string }) => entry.tag === '0018_unique_project_prefix')
  writeFileSync(journalPath, JSON.stringify({ ...journal, entries: journal.entries.slice(0, uniqueIndex) }))

  try {
    await runMigrations(url, folder)
    await client.query(`INSERT INTO "user" (id, name, email) VALUES ('a', 'A', 'a@example.com'), ('b', 'B', 'b@example.com')`)
    await client.query(`INSERT INTO project (owner_id, name, prefix) VALUES ('a', 'Alpha', 'CF'), ('b', 'Beta', 'CF'), ('b', 'Gamma', 'GA')`)

    const error = await runMigrations(url).catch((cause: unknown) => cause)
    // The startup log prints the failed query with this database error as its cause.
    expect((error as Error).cause).toMatchObject({ message: expect.stringMatching(/^Project prefixes must be unique.*: CF: \S+ \(Alpha\), \S+ \(Beta\)$/) })

    const { rows: indexes } = await client.query(`SELECT indexname FROM pg_indexes WHERE tablename = 'project' ORDER BY indexname`)
    expect(indexes.map(row => row.indexname)).toContain('project_owner_id_prefix_unique')
    expect(indexes.map(row => row.indexname)).not.toContain('project_prefix_unique')
    const { rows } = await client.query('SELECT count(*)::int AS count FROM drizzle.__drizzle_migrations')
    expect(rows[0].count).toBe(uniqueIndex)

    // After the documented fix the upgrade runs through.
    await client.query(`UPDATE project SET prefix = 'BE' WHERE name = 'Beta'`)
    await runMigrations(url)
    const { rows: after } = await client.query(`SELECT indexname FROM pg_indexes WHERE tablename = 'project'`)
    expect(after.map(row => row.indexname)).toContain('project_prefix_unique')
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})
