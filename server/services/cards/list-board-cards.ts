import { and, asc, eq } from 'drizzle-orm'

import type { Database } from '#server/database'
import { card } from '#server/database/schema/card'
import { project } from '#server/database/schema/project'

type CardDatabase = Pick<Database, 'select'>

export async function listBoardCards(
  database: CardDatabase,
  projectId: string,
  ownerId: string
) {
  const [ownedProject] = await database
    .select({ prefix: project.prefix })
    .from(project)
    .where(and(eq(project.id, projectId), eq(project.ownerId, ownerId)))
    .limit(1)

  if (!ownedProject) return

  const cards = await database
    .select()
    .from(card)
    .where(and(eq(card.projectId, projectId), eq(card.type, 'issue'), eq(card.backlogSection, 'ready')))
    .orderBy(asc(card.rank))

  return cards.map(card => ({
    ...card,
    key: `${ownedProject.prefix}-${card.number}`
  }))
}
