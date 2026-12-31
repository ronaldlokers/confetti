import { and, asc, eq, isNull, sql } from 'drizzle-orm'

import type { Database } from '#server/database'
import { cardType } from '#server/database/schema/card-type'
import type { IssueKind } from '#shared/constants/card'

type TypeDatabase = Pick<Database, 'select'>

// Like the status columns, these name the `card` table directly: use them in a query that selects from `card` unaliased.
export const cardTypeColumns = {
  issueKind: sql<IssueKind>`(select ct.legacy_kind from card_type ct where ct.id = card.type_id)`,
  cardType: sql<{ id: string, name: string, icon: string, color: string }>`(select json_build_object('id', ct.id, 'name', ct.name, 'icon', ct.icon, 'color', ct.color) from card_type ct where ct.id = card.type_id)`
}

export class CardTypeNotFoundError extends Error {
  constructor() {
    super('Card type not found')
    this.name = 'CardTypeNotFoundError'
  }
}

/** The id of a Main type of the project: by id, or by what the deprecated `issueKind` calls it (null is Issue). */
export async function resolveMainTypeId(db: TypeDatabase, projectId: string, wanted: { id: string } | { kind: IssueKind }) {
  const [found] = await db.select({ id: cardType.id }).from(cardType)
    .where(and(
      eq(cardType.projectId, projectId),
      eq(cardType.level, 'issue'),
      isNull(cardType.archivedAt),
      'id' in wanted
        ? eq(cardType.id, wanted.id)
        : wanted.kind === null ? isNull(cardType.legacyKind) : eq(cardType.legacyKind, wanted.kind)
    ))
    .orderBy(asc(cardType.position))
    .limit(1)

  if (!found) throw new CardTypeNotFoundError()
  return found.id
}

/** A project's card types, in the order menus show them. */
export function listCardTypes(db: TypeDatabase, projectId: string) {
  return db.select({
    id: cardType.id,
    level: cardType.level,
    name: cardType.name,
    pluralName: cardType.pluralName,
    icon: cardType.icon,
    color: cardType.color,
    description: cardType.description,
    archived: sql<boolean>`${cardType.archivedAt} is not null`
  }).from(cardType).where(eq(cardType.projectId, projectId)).orderBy(asc(cardType.position))
}
