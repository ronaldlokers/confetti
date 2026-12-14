import { readFileSync } from 'node:fs'
import { env } from 'node:process'

import { sql } from 'drizzle-orm'
import { afterAll, expect, test } from 'vitest'

import { createDatabase } from '#server/database'

const databaseUrl = env.CONFETTI_DATABASE_URL
if (!databaseUrl) throw new Error('CONFETTI_DATABASE_URL is required to run database tests')
const database = createDatabase(databaseUrl)
afterAll(() => database.$client.end())

test('removes task_rank without changing existing subtask order or unrelated ranks', async () => {
  await database.transaction(async (transaction) => {
    await transaction.execute(sql`
      create temp table card (
        id integer primary key,
        project_id integer not null,
        parent_card_id integer,
        rank integer not null check (rank > 0),
        task_rank integer constraint card_task_rank_positive check (task_rank > 0),
        unique (project_id, rank)
      ) on commit drop;
      create unique index card_parent_id_task_rank_unique on card (parent_card_id, task_rank);
      insert into card values
        (1, 1, null, 1, null),
        (2, 1, 1, 2, 2),
        (3, 1, null, 3, null),
        (4, 1, 1, 4, 1),
        (5, 1, 3, 5, 1),
        (6, 2, null, 1, null),
        (7, 2, 6, 2, null);
    `)
    const migration = readFileSync(new URL('./0006_reuse_card_rank.sql', import.meta.url), 'utf8')
    for (const statement of migration.split('--> statement-breakpoint')) {
      await transaction.execute(sql.raw(statement))
    }

    const result = await transaction.execute(sql`select * from card order by project_id, rank`)
    expect(result.fields.map(field => field.name)).not.toContain('task_rank')
    expect(result.rows.map(row => [row.id, row.rank])).toEqual([
      [1, 1], [4, 2], [3, 3], [2, 4], [5, 5], [6, 1], [7, 2]
    ])
  })
})
