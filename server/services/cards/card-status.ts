import { and, asc, eq, getTableColumns, sql } from 'drizzle-orm'

import type { Database } from '#server/database'
import { card } from '#server/database/schema/card'
import { cardType } from '#server/database/schema/card-type'
import { projectStatus } from '#server/database/schema/project-status'
import type { CardStatus } from '#shared/constants/card'
import { cardTypeColumns } from './card-type'

type StatusDatabase = Pick<Database, 'select'>

// A card's status category and name, looked up from its status. Like `blockers`, these name the `card` table
// directly, so use them in a query that selects from `card` unaliased.
export const cardCategory = sql<CardStatus>`(select ps.category from project_status ps where ps.id = card.status_id)`
export const cardStatusName = sql<string>`(select ps.name from project_status ps where ps.id = card.status_id)`

/** The same lookup for a card table aliased in raw SQL, such as `c`. */
export const categoryOf = (alias: string) => sql.raw(`(select ps.category from project_status ps where ps.id = ${alias}.status_id)`)

/** Every card column plus `status` (the category), `statusName` and the card's type. */
export const cardColumns = { ...getTableColumns(card), status: cardCategory, statusName: cardStatusName, ...cardTypeColumns }

/** The columns an API card carries for its status. */
export const cardStatusColumns = { status: cardCategory, statusId: card.statusId, statusName: cardStatusName }

export class StatusNotFoundError extends Error {
  constructor() {
    super('Status not found')
    this.name = 'StatusNotFoundError'
  }
}

/** The status a new card starts in: the project's first one in the to do category. */
export async function defaultStatusId(db: StatusDatabase, projectId: string) {
  const [found] = await db.select({ id: projectStatus.id }).from(projectStatus)
    .where(and(eq(projectStatus.projectId, projectId), eq(projectStatus.category, 'todo')))
    .orderBy(asc(projectStatus.position)).limit(1)
  if (!found) throw new StatusNotFoundError()
  return found.id
}

/** A project's status by id or name (ignoring case), else the first one of that category: `done` finds Done or any done status. */
export async function resolveStatus(db: StatusDatabase, projectId: string, value: string) {
  const statuses = await db.select().from(projectStatus)
    .where(eq(projectStatus.projectId, projectId)).orderBy(asc(projectStatus.position))
  const found = statuses.find(status => status.id === value)
    ?? statuses.find(status => status.name.toLowerCase() === value.toLowerCase())
    ?? statuses.find(status => status.category === value)
  if (!found) throw new StatusNotFoundError()
  return found
}

/** Rows of `card` with the status and type columns attached; for rows from insert or update returning. */
export async function withStatus<Row extends { statusId: string, typeId: string }>(db: StatusDatabase, row: Row) {
  const [found] = await db.select({ status: projectStatus.category, statusName: projectStatus.name })
    .from(projectStatus).where(eq(projectStatus.id, row.statusId))
  if (!found) throw new StatusNotFoundError()
  const [type] = await db.select({ issueKind: cardType.legacyKind, id: cardType.id, name: cardType.name, icon: cardType.icon, color: cardType.color })
    .from(cardType).where(eq(cardType.id, row.typeId))
  const { issueKind, ...reference } = type!
  return { ...row, ...found, issueKind, cardType: reference }
}
