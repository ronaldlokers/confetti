import { randomUUID } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'

import type pg from 'pg'
import { expect, test } from 'vitest'

import { createScratchDatabase } from '~~/test/helpers/database'

const migrationsDirectory = new URL('./', import.meta.url)
const migrationFiles = readdirSync(migrationsDirectory).filter(file => /^\d{4}_.*\.sql$/.test(file)).sort()
const target = '0009_backlog_sections.sql'

// Runs a migration file statement by statement in one transaction, the way drizzle does.
async function apply(client: pg.PoolClient, file: string) {
  await client.query('begin')
  for (const statement of readFileSync(new URL(file, migrationsDirectory), 'utf8').split('--> statement-breakpoint')) {
    await client.query(statement)
  }
  await client.query('commit')
}

// A scratch database, so this worker's own database is never migrated back and forth.
test('0009 gives every existing project its three sections and leaves cards where they were', async () => {
  const { database } = await createScratchDatabase()
  const client = await database.$client.connect()

  try {
    for (const file of migrationFiles.filter(file => file < target)) await apply(client, file)

    await client.query(`insert into "user" (id, name, email) values ('u1', 'Owner', 'owner@example.com')`)
    const { rows: projects } = await client.query<{ id: string }>(
      `insert into project (owner_id, name, prefix) values ('u1', 'First', 'FI'), ('u1', 'Second', 'SE') returning id`
    )
    const [first, second] = projects.map(row => row.id)
    // Project without any card: it still has to get its sections.
    const { rows: [emptyProject] } = await client.query<{ id: string }>(
      `insert into project (owner_id, name, prefix) values ('u1', 'Empty', 'EM') returning id`
    )
    let number = 0
    for (const projectId of [first, second]) {
      for (const backlogSection of ['inbox', 'refined', 'ready']) {
        number++
        await client.query(
          `insert into card (project_id, number, rank, title, backlog_section) values ($1, $2, $2, $3, $4)`,
          [projectId, number, `Card ${number}`, backlogSection]
        )
      }
    }

    await apply(client, target)

    for (const projectId of [first, second, emptyProject!.id]) {
      const { rows } = await client.query(
        `select key, name, position from section where project_id = $1 order by position`, [projectId]
      )
      expect(rows).toEqual([
        { key: 'ready', name: 'Ready', position: 0 },
        { key: 'refined', name: 'Refined', position: 1 },
        { key: 'inbox', name: 'Inbox', position: 2 }
      ])
    }
    const { rows: cards } = await client.query(
      `select project_id, number, backlog_section from card order by number`
    )
    expect(cards.map(row => [row.number, row.backlog_section])).toEqual([
      [1, 'inbox'], [2, 'refined'], [3, 'ready'], [4, 'inbox'], [5, 'refined'], [6, 'ready']
    ])
    expect(cards.map(row => row.project_id)).toEqual([first, first, first, second, second, second])

    // The check constraint is gone and the key column is wide enough for a uuid; the foreign key now guards the value.
    const uuidKey = randomUUID()
    await client.query(`insert into section (project_id, key, name, position) values ($1, $2, 'Sprint', 3)`, [first, uuidKey])
    await client.query(`update card set backlog_section = $1 where number = 1`, [uuidKey])
    await expect(client.query(`update card set backlog_section = $1 where number = 4`, [uuidKey])).rejects.toThrow(/card_project_id_backlog_section_fk/)
  } finally {
    client.release()
  }
})
