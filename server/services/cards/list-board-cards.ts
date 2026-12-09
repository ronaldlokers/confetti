import { and, asc, eq, getTableColumns } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'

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

  const epic = alias(card, 'epic')
  const cards = await database
    .select({ ...getTableColumns(card), epic: { number: epic.number, title: epic.title } })
    .from(card)
    .leftJoin(epic, and(eq(epic.id, card.epicId), eq(epic.projectId, card.projectId), eq(epic.type, 'epic')))
    .where(and(eq(card.projectId, projectId), eq(card.type, 'issue'), eq(card.backlogSection, 'ready')))
    .orderBy(asc(card.rank))

  return cards.map(({ epic, ...card }) => ({
    ...card,
    key: `${ownedProject.prefix}-${card.number}`,
    epic: epic ? { key: `${ownedProject.prefix}-${epic.number}`, title: epic.title } : null
  }))
}
