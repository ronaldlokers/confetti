import { type AnyColumn, and, inArray, sql } from 'drizzle-orm'

import { card } from '#server/database/schema/card'
import { cardCategory } from './card-status'
import { cardLabel, label } from '#server/database/schema/label'
import type { CardStatus } from '#shared/constants/card'
import type { CardLabelResponse } from '#shared/contracts/card'

// Each card's labels, active and archived, by name ignoring case (as in get-card): one correlated lookup in the
// same query, so no request per card.
export const cardLabels = () => sql<CardLabelResponse[]>`coalesce((
  select json_agg(json_build_object('id', ${label.id}, 'name', ${label.name}, 'color', ${label.color},
    'archived', ${label.archivedAt} is not null) order by lower(${label.name}), ${label.id})
  from ${cardLabel} inner join ${label} on ${label.id} = ${cardLabel.labelId}
  where ${cardLabel.cardId} = ${card.id} and ${cardLabel.projectId} = ${card.projectId}), '[]'::json)`

// Cards carrying any of the labels; no labels means no filter. Archived labels match like active ones.
export const hasAnyLabel = (labelIds: string[]) => labelIds.length
  ? sql`exists (select 1 from ${cardLabel} where ${cardLabel.cardId} = ${card.id}
      and ${cardLabel.projectId} = ${card.projectId} and ${inArray(cardLabel.labelId, labelIds)})`
  : undefined

export type CardFilters = { label?: string[], epic?: string[], status?: CardStatus[] }

// The list filters: any of the labels, any of the epics (by key; a key of another project matches nothing) and any
// of the statuses; an empty or missing list is no filter. `epicNumber` is the joined epic's number.
export function cardFilters(filters: CardFilters, prefix: string, epicNumber: AnyColumn) {
  const epicNumbers = (filters.epic ?? []).flatMap((key) => {
    const separator = key.lastIndexOf('-')
    return key.slice(0, separator) === prefix ? [Number(key.slice(separator + 1))] : []
  })
  return and(
    hasAnyLabel(filters.label ?? []),
    filters.epic?.length ? (epicNumbers.length ? inArray(epicNumber, epicNumbers) : sql`false`) : undefined,
    filters.status?.length ? inArray(cardCategory, filters.status) : undefined
  )
}
