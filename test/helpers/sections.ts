import { randomUUID } from 'node:crypto'

import { and, eq, gte, sql } from 'drizzle-orm'

import type { Database } from '~~/server/database'
import { section } from '~~/server/database/schema/section'

/** Inserts a section with a uuid key at `position` and pushes the sections from there down by one. Returns its key. */
export async function insertSectionAt(
  database: Pick<Database, 'insert' | 'update'>,
  projectId: string,
  name: string,
  position: number
) {
  const key = randomUUID()

  await database.update(section)
    .set({ position: sql`${section.position} + 1` })
    .where(and(eq(section.projectId, projectId), gte(section.position, position)))
  await database.insert(section).values({ projectId, key, name, position })

  return key
}
