import { readdirSync, readFileSync } from 'node:fs'

import type pg from 'pg'
import { expect, test } from 'vitest'

import { createScratchDatabase } from '~~/test/helpers/database'

const migrationsDirectory = new URL('./', import.meta.url)
const migrationFiles = readdirSync(migrationsDirectory).filter(file => /^\d{4}_.*\.sql$/.test(file)).sort()
const target = '0035_project_members.sql'

// Runs a migration file statement by statement in one transaction, the way drizzle does.
async function apply(client: pg.PoolClient, file: string) {
  await client.query('begin')
  for (const statement of readFileSync(new URL(file, migrationsDirectory), 'utf8').split('--> statement-breakpoint')) {
    await client.query(statement)
  }
  await client.query('commit')
}

// A scratch database, so this worker's own database is never migrated back and forth.
test('0035 makes every existing project owner an Owner of that project', async () => {
  const { database } = await createScratchDatabase()
  const client = await database.$client.connect()

  try {
    for (const file of migrationFiles.filter(file => file < target)) await apply(client, file)

    await client.query(`insert into "user" (id, name, email) values ('u1', 'One', 'one@example.com'), ('u2', 'Two', 'two@example.com')`)
    await client.query(`insert into project (owner_id, name, prefix) values ('u1', 'First', 'FI'), ('u1', 'Second', 'SE'), ('u2', 'Third', 'TH')`)

    await apply(client, target)

    const { rows } = await client.query(
      `select p.prefix, m.user_id, m.role from project_member m join project p on p.id = m.project_id order by p.prefix`
    )
    expect(rows).toEqual([
      { prefix: 'FI', user_id: 'u1', role: 'owner' },
      { prefix: 'SE', user_id: 'u1', role: 'owner' },
      { prefix: 'TH', user_id: 'u2', role: 'owner' }
    ])
  } finally {
    client.release()
  }
})
