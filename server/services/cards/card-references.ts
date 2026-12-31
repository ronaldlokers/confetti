import { and, desc, eq, ilike, inArray, isNull, ne, or, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'

import type { Database } from '#server/database'
import { card } from '#server/database/schema/card'
import { project } from '#server/database/schema/project'
import { isProjectMember } from '#server/services/projects/project-access'
import { cardKeySchema } from '#shared/contracts/card'
import { cardCategory, cardStatusName } from './card-status'
import { cardTypeColumns } from './card-type'

type Query = Pick<Database, 'select'>

const epic = alias(card, 'epic')
const key = sql<string>`${project.prefix} || '-' || ${card.number}`

function selectReferences(database: Query, links = false, projectId?: string) {
  return database.select({
    key,
    type: card.type,
    ...(links && cardTypeColumns),
    ...(projectId && { project: sql<string | undefined>`case when ${project.id} <> ${projectId} then ${project.name} end` }),
    title: card.title,
    status: cardCategory,
    statusName: cardStatusName,
    epic: sql<{ key: string, title: string } | null>`case when ${epic.id} is null then null
      else json_build_object('key', ${project.prefix} || '-' || ${epic.number}, 'title', ${epic.title}) end`,
    taskCount: sql<number>`(select count(*)::int from card t where t.parent_card_id = ${card.id} and t.type = 'task')`,
    doneTaskCount: sql<number>`(select count(*)::int from card t where t.parent_card_id = ${card.id} and t.type = 'task' and (select ps.category from project_status ps where ps.id = t.status_id) = 'done')`
  })
    .from(card)
    .innerJoin(project, eq(card.projectId, project.id))
    .leftJoin(epic, and(eq(epic.id, card.epicId), eq(epic.projectId, card.projectId), eq(epic.type, 'epic')))
    .$dynamic()
}

/** The cards behind links in Markdown, in one query. Keys the reader cannot see are left out, so a link never leaks a title.
 * An API token passes the projects it may read. */
export async function resolveCardReferences(database: Query, ownerId: string, keys: string[], readableProjectIds?: string[]) {
  const valid = [...new Set(keys)].filter(value => cardKeySchema.safeParse(value).success)
  if (valid.length === 0) return []

  return selectReferences(database).where(and(
    isProjectMember(ownerId),
    inArray(key, valid),
    readableProjectIds && inArray(project.id, readableProjectIds)
  ))
}

/** At most 8 cards of a project matching a key or title: an exact key first, then the latest changed. The link picker
 * (links) searches every active project of the owner, this project's cards first, and names the project of the others. */
export async function searchCardReferences(database: Query, ownerId: string, projectId: string, query: string, excludeKey?: string, links = false, readableProjectIds?: string[]) {
  const term = query.trim()
  const pattern = `%${term.replace(/[\\%_]/g, '\\$&')}%`

  const rows = await selectReferences(database, links, links ? projectId : undefined)
    .where(and(
      isProjectMember(ownerId),
      links ? isNull(project.archivedAt) : eq(project.id, projectId),
      readableProjectIds && inArray(project.id, readableProjectIds),
      excludeKey ? ne(key, excludeKey) : undefined,
      isNull(card.archivedAt),
      links ? ne(card.type, 'epic') : undefined,
      term ? or(ilike(card.title, pattern), ilike(key, pattern)) : undefined
    ))
    .orderBy(desc(sql`upper(${key}) = upper(${term})`), ...(links ? [desc(sql`${project.id} = ${projectId}`)] : []), desc(card.updatedAt))
    .limit(8)
  return rows.map(({ project, ...row }: typeof rows[number] & { project?: string | null }) => project ? { ...row, project } : row)
}
