import { and, asc, eq, isNull, or, sql } from 'drizzle-orm'

import type { Database } from '#server/database'
import { card } from '#server/database/schema/card'
import { cardType } from '#server/database/schema/card-type'
import { allowsParent, type IssueKind } from '#shared/constants/card'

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

/** What a type says about its parent, as responses give it: a step always needs one. */
export const parentColumns = {
  parentTypeIds: cardType.parentTypeIds,
  parentRequired: sql<boolean>`${cardType.level} = 'task' or ${cardType.parentRequired}`
}

/** A parent the card's type does not allow, or a required one left out. */
export class CardParentError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CardParentError'
  }
}

/**
 * Checks a Main card's epic against the rules of its type; without a type id it is the one a new card gets.
 * Only for a new card or a changed epic: cards from before a rule changed stay as they are.
 */
export async function assertEpicAllowed(db: TypeDatabase, projectId: string, typeId: string | undefined, epicId: string | null) {
  const [type] = await db.select().from(cardType)
    .where(and(eq(cardType.projectId, projectId), typeId
      ? eq(cardType.id, typeId)
      : and(eq(cardType.level, 'issue'), isNull(cardType.archivedAt))))
    .orderBy(asc(cardType.position))
    .limit(1)
  if (!type) throw new CardTypeNotFoundError()

  if (!epicId) {
    if (type.parentRequired) throw new CardParentError(`A ${type.name} card needs an epic.`)
    return
  }
  if (!type.parentTypeIds) return
  const [epic] = await db.select({ typeId: card.typeId }).from(card).where(eq(card.id, epicId)).limit(1)
  if (!allowsParent(type, epic?.typeId)) throw new CardParentError(`A ${type.name} card cannot be under this epic's type.`)
}

/** The first Steps type that may sit under a card of `parentTypeId`. */
export async function resolveTaskTypeId(db: TypeDatabase, projectId: string, parentTypeId: string) {
  const [found] = await db.select({ id: cardType.id }).from(cardType)
    .where(and(
      eq(cardType.projectId, projectId),
      eq(cardType.level, 'task'),
      isNull(cardType.archivedAt),
      or(isNull(cardType.parentTypeIds), sql`${parentTypeId}::uuid = any(${cardType.parentTypeIds})`)
    ))
    .orderBy(asc(cardType.position))
    .limit(1)

  if (!found) throw new CardParentError('No step type may sit under this card\'s type.')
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
    archived: sql<boolean>`${cardType.archivedAt} is not null`,
    ...parentColumns
  }).from(cardType).where(eq(cardType.projectId, projectId)).orderBy(asc(cardType.position))
}
