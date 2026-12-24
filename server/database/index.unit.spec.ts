import { sql } from 'drizzle-orm'
import { expect, test } from 'vitest'
import { database } from '~~/test/helpers/database'

test('connects to PostgreSQL', async () => {
  const result = await database.execute(
    sql<{ value: number }>`SELECT 1 AS value`
  )

  expect(result.rows).toEqual([{ value: 1 }])
})
