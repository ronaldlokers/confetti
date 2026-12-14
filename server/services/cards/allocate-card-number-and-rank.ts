import { eq, sql } from 'drizzle-orm'

import type { Database } from '#server/database'
import { card } from '#server/database/schema/card'
import { project } from '#server/database/schema/project'

type DatabaseTransaction = Parameters<Parameters<Database['transaction']>[0]>[0]

export async function allocateCardNumberAndRank(
  transaction: DatabaseTransaction,
  projectId: string
) {
  await transaction.execute(sql`select pg_advisory_xact_lock(hashtext(${projectId}))`)

  // The counter only grows, so a deleted card's number is never handed out again.
  // greatest() with the live max also covers cards inserted without the counter.
  const [counter] = await transaction
    .update(project)
    .set({
      updatedAt: project.updatedAt,
      lastCardNumber: sql`greatest(${project.lastCardNumber}, coalesce((select max(${card.number}) from ${card} where ${card.projectId} = ${project.id}), 0)) + 1`
    })
    .where(eq(project.id, projectId))
    .returning({ number: project.lastCardNumber })

  const [allocation] = await transaction
    .select({ rank: sql<number>`coalesce(max(${card.rank}), 0) + 1` })
    .from(card)
    .where(eq(card.projectId, projectId))

  if (!counter || !allocation) {
    throw new Error('Card number and rank could not be allocated')
  }

  return { number: counter.number, rank: allocation.rank }
}
