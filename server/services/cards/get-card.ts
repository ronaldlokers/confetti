import { and, eq } from 'drizzle-orm'

import type { Database } from '#server/database'
import { card } from '#server/database/schema/card'
import { project } from '#server/database/schema/project'

type CardDatabase = Pick<Database, 'select'>

export async function getCard(
  database: CardDatabase,
  key: string,
  ownerId: string
) {
  const separator = key.lastIndexOf('-')
  const prefix = key.slice(0, separator)
  const number = Number(key.slice(separator + 1))

  const [result] = await database
    .select({
      id: card.id,
      keyPrefix: project.prefix,
      number: card.number,
      title: card.title,
      description: card.description,
      backlogSection: card.backlogSection,
      status: card.status,
      rank: card.rank,
      createdAt: card.createdAt,
      updatedAt: card.updatedAt,
      projectId: project.id,
      projectName: project.name
    })
    .from(card)
    .innerJoin(project, eq(card.projectId, project.id))
    .where(and(
      eq(project.ownerId, ownerId),
      eq(project.prefix, prefix),
      eq(card.number, number)
    ))
    .limit(1)

  return result && { ...result, key: `${result.keyPrefix}-${result.number}` }
}
