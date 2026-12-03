import { eq, sql } from 'drizzle-orm'

import type { Database } from '#server/database'
import { card } from '#server/database/schema/card'

type DatabaseTransaction = Parameters<Parameters<Database['transaction']>[0]>[0]

export async function allocateCardNumberAndRank(
  transaction: DatabaseTransaction,
  projectId: string
) {
  await transaction.execute(sql`select pg_advisory_xact_lock(hashtext(${projectId}))`)

  const [allocation] = await transaction
    .select({
      number: sql<number>`coalesce(max(${card.number}), 0) + 1`,
      rank: sql<number>`coalesce(max(${card.rank}), 0) + 1`
    })
    .from(card)
    .where(eq(card.projectId, projectId))

  if (!allocation) {
    throw new Error('Card number and rank could not be allocated')
  }

  return allocation
}
