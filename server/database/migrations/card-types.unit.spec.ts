import { readdirSync, readFileSync } from 'node:fs'

import type pg from 'pg'
import { expect, test } from 'vitest'

import { createScratchDatabase } from '~~/test/helpers/database'

const migrationsDirectory = new URL('./', import.meta.url)
const migrationFiles = readdirSync(migrationsDirectory).filter(file => /^\d{4}_.*\.sql$/.test(file)).sort()
const target = '0065_card_types.sql'

// Runs a migration file statement by statement in one transaction, the way drizzle does.
async function apply(client: pg.PoolClient, file: string) {
  await client.query('begin')
  for (const statement of readFileSync(new URL(file, migrationsDirectory), 'utf8').split('--> statement-breakpoint')) {
    await client.query(statement)
  }
  await client.query('commit')
}

test('0065 gives every existing card the type it behaved as', async () => {
  const { database } = await createScratchDatabase()
  const client = await database.$client.connect()

  try {
    for (const file of migrationFiles.filter(file => file < target)) await apply(client, file)

    await client.query(`insert into "user" (id, name, email) values ('u1', 'One', 'one@example.com')`)
    await client.query(`insert into project (owner_id, name, prefix) values ('u1', 'First', 'FI')`)
    await client.query(`insert into section (project_id, key, name, position) select id, 'inbox', 'Inbox', 1 from project`)
    await client.query(`insert into project_status (project_id, name, category, position) select id, 'To Do', 'todo', 1 from project where not exists (select 1 from project_status)`)
    await client.query(`
      insert into card (project_id, number, rank, title, type, issue_kind, status_id, backlog_section, parent_card_id)
      select p.id, v.number, v.number, v.title, v.type, v.kind, (select id from project_status where project_id = p.id order by position limit 1), 'inbox', null
      from project p, (values (1, 'Plain', 'issue', null), (2, 'Story', 'issue', 'story'), (3, 'Bug', 'issue', 'bug'), (4, 'Epic', 'epic', null)) as v(number, title, type, kind)`)

    await apply(client, target)

    const { rows } = await client.query(
      `select c.title, t.name, t.level from card c join card_type t on t.id = c.type_id order by c.number`
    )
    expect(rows).toEqual([
      { title: 'Plain', name: 'Issue', level: 'issue' },
      { title: 'Story', name: 'Story', level: 'issue' },
      { title: 'Bug', name: 'Bug', level: 'issue' },
      { title: 'Epic', name: 'Epic', level: 'epic' }
    ])
  } finally {
    client.release()
  }
})
