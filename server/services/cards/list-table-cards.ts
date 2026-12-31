import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import { z } from 'zod'

import { card } from '#server/database/schema/card'
import { customField } from '#server/database/schema/custom-field'
import { project } from '#server/database/schema/project'
import { isProjectMember } from '#server/services/projects/project-access'
import type { tableCardsQuerySchema } from '#shared/contracts/card'
import type { Database } from '#server/database'
import { listCardAssignees } from './card-assignees'
import { listBoardCardFields } from './card-custom-fields'
import { cardFilters, cardLabels, customFieldFilters } from './card-filter-sql'
import { blockersFor } from './card-links'
import { cardColumns } from './card-status'
import { cardTypeColumns } from './card-type'

export class TableCursorError extends Error {
  constructor() {
    super('Invalid cursor')
    this.name = 'TableCursorError'
  }
}

type TableQuery = z.output<typeof tableCardsQuerySchema>

/** A range literal as PostgreSQL prints it, in order: a forged one with from above to would fail the cast. */
function isRangeLiteral(literal: string, end: z.ZodType, order: (end: string) => number) {
  const match = /^[[(]([^,]*),([^,]*)[\])]$/.exec(literal)
  if (!match) return false
  const [, from, to] = match as unknown as [string, string, string]
  return [from, to].every(text => !text || end.safeParse(text).success) && (!from || !to || order(from) <= order(to))
}

// What a sort value looks like in a cursor, so a forged one is a 400 and not a failed cast.
const kinds = {
  integer: z.string().regex(/^\d{1,9}$/),
  numeric: z.string().regex(/^-?\d+(\.\d+)?$/),
  text: z.string().refine(value => !value.includes('\0')),
  date: z.iso.date(),
  boolean: z.enum(['true', 'false']),
  numrange: z.string().refine(value => isRangeLiteral(value, z.string().regex(/^-?\d+(\.\d+)?$/), Number)),
  daterange: z.string().refine(value => isRangeLiteral(value, z.iso.date(), Date.parse))
}
type SortColumn = { value: ReturnType<typeof sql>, kind: keyof typeof kinds }

// The query selects from `card` unaliased, as in card-status.
const columns: Record<string, SortColumn> = {
  key: { value: sql`card.number`, kind: 'integer' },
  title: { value: sql`lower(card.title)`, kind: 'text' },
  status: { value: sql`(select ps.position from project_status ps where ps.id = card.status_id)`, kind: 'integer' },
  section: { value: sql`(select s.position from section s where s.project_id = card.project_id and s.key = card.backlog_section)`, kind: 'integer' },
  priority: { value: sql`array_position(array['low', 'medium', 'high', 'urgent'], card.priority::text)`, kind: 'integer' },
  estimate: { value: sql`card.estimate`, kind: 'integer' },
  dueDate: { value: sql`card.due_date`, kind: 'date' }
}

/** The column or active custom field to sort on; nothing for another field id, which leaves key order. */
async function sortColumn(database: Pick<Database, 'select'>, projectId: string, sort: string): Promise<SortColumn> {
  if (columns[sort]) return columns[sort]

  const [field] = await database.select({ type: customField.type, rangeOf: customField.rangeOf }).from(customField)
    .where(and(eq(customField.id, sort), eq(customField.projectId, projectId), isNull(customField.archivedAt)))
    .limit(1)
  if (!field) return { value: sql`null::integer`, kind: 'integer' }

  const stored = (column: ReturnType<typeof sql>) => sql`(select ${column} from card_custom_field_value v
    left join custom_field_option o on o.id = v.option_id where v.card_id = card.id and v.field_id = ${sort})`
  switch (field.type) {
    case 'number':
    case 'currency': return { value: stored(sql`v.number_value`), kind: 'numeric' }
    case 'date': return { value: stored(sql`v.date_value`), kind: 'date' }
    // No value is unchecked, as in the filters.
    case 'checkbox': return { value: sql`coalesce(${stored(sql`v.boolean_value`)}, false)`, kind: 'boolean' }
    case 'single_select': return { value: stored(sql`o.position`), kind: 'integer' }
    // PostgreSQL orders ranges by from, then to, an open from first and an open to last.
    case 'range': return field.rangeOf === 'date'
      ? { value: stored(sql`v.date_range_value`), kind: 'daterange' }
      : { value: stored(sql`v.number_range_value`), kind: 'numrange' }
    default: return { value: stored(sql`lower(v.text_value)`), kind: 'text' }
  }
}

// The last row of a page: its sort value and number, so the next page starts after it whatever changed in between.
const cursorSchema = z.tuple([z.string(), z.string(), z.string().nullable(), z.int32()])

function readCursor(cursor: string, { sort, direction }: TableQuery, kind: SortColumn['kind']) {
  let json: unknown
  try {
    json = JSON.parse(Buffer.from(cursor, 'base64url').toString())
  } catch {
    throw new TableCursorError()
  }
  const parsed = cursorSchema.safeParse(json)
  if (!parsed.success) throw new TableCursorError()
  const [cursorSort, cursorDirection, value, number] = parsed.data
  if (cursorSort !== sort || cursorDirection !== direction || (value !== null && !kinds[kind].safeParse(value).success)) throw new TableCursorError()
  return { value, number }
}

/** Every unarchived issue of the project, one page at a time, sorted by one column with empty values last. */
export async function listTableCards(database: Pick<Database, 'select'>, projectId: string, ownerId: string, query: TableQuery) {
  const [ownedProject] = await database
    .select({ prefix: project.prefix })
    .from(project)
    .where(and(eq(project.id, projectId), isProjectMember(ownerId)))
    .limit(1)

  if (!ownedProject) return

  const { value: key, kind } = await sortColumn(database, projectId, query.sort)
  const after = query.cursor === undefined ? undefined : readCursor(query.cursor, query, kind)
  const later = query.direction === 'asc' ? sql`>` : sql`<`
  const cursorValue = sql`${after?.value}::${sql.raw(kind)}`

  const fieldFilters = await customFieldFilters(database, projectId, query.field)
  const epic = alias(card, 'epic')
  const inTable = and(eq(card.projectId, projectId), eq(card.type, 'issue'), isNull(card.archivedAt))
  const epicOfCard = and(eq(epic.id, card.epicId), eq(epic.projectId, card.projectId), eq(epic.type, 'epic'))
  const filters = and(
    cardFilters(query, ownedProject.prefix, epic.number, ownerId), fieldFilters,
    query.kind.length ? inArray(sql`coalesce(${cardTypeColumns.issueKind}, 'unspecified')`, query.kind) : undefined,
    query.cardType.length ? inArray(card.typeId, query.cardType) : undefined,
    query.section.length ? inArray(card.backlogSection, query.section) : undefined,
    // ponytail: case is ignored but accents are not (the backlog search folds them); needs the unaccent extension.
    query.q ? sql`strpos(lower(${`${ownedProject.prefix}-`}::text || card.number || ' ' || card.title), lower(${query.q})) > 0` : undefined
  )
  const [counts] = await database
    .select({
      total: sql<number>`count(*)::int`,
      matching: filters ? sql<number>`(count(*) filter (where ${filters}))::int` : sql<number>`count(*)::int`
    })
    .from(card)
    .leftJoin(epic, epicOfCard)
    .where(inTable)

  const rows = await database
    .select({ ...cardColumns, blockers: blockersFor(ownerId), labels: cardLabels(), epic: { number: epic.number, title: epic.title }, sortValue: sql<string | null>`(${key})::text` })
    .from(card)
    .leftJoin(epic, epicOfCard)
    .where(and(inTable, filters,
      after && (after.value === null
        ? sql`(${key} is null and card.number > ${after.number})`
        : sql`(${key} ${later} ${cursorValue} or (${key} = ${cursorValue} and card.number > ${after.number}) or ${key} is null)`)
    ))
    .orderBy(query.direction === 'asc' ? sql`${key} asc nulls last` : sql`${key} desc nulls last`, asc(card.number))
    // One more than asked, to know whether there is a next page.
    .limit(query.limit + 1)

  const page = rows.slice(0, query.limit)
  const last = rows.length > query.limit ? page.at(-1)! : undefined
  const fields = await listBoardCardFields(database, projectId, page.map(item => item.id), true)
  const assignees = await listCardAssignees(database, page.map(item => item.id))

  return {
    ...counts!,
    items: page.map(({ epic, sortValue: _sortValue, ...card }) => ({
      ...card,
      customFields: fields.get(card.id) ?? [],
      assignees: assignees.get(card.id) ?? [],
      key: `${ownedProject.prefix}-${card.number}`,
      epic: epic ? { key: `${ownedProject.prefix}-${epic.number}`, title: epic.title } : null
    })),
    nextCursor: last && Buffer.from(JSON.stringify([query.sort, query.direction, last.sortValue, last.number])).toString('base64url')
  }
}
