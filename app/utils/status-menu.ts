import type { DropdownMenuItem } from '@nuxt/ui'

import type { CardSummaryResponse } from '#shared/contracts/card'
import type { ProjectStatusResponse } from '#shared/contracts/status'

/** The status menu of a card: the project's own statuses, in board order. */
export function statusMenuItems(
  statuses: ProjectStatusResponse[],
  card: Pick<CardSummaryResponse, 'status' | 'statusId' | 'blockers'>,
  busy: boolean,
  select: (statusId: string) => unknown
): DropdownMenuItem[][] {
  return [statuses.map(status => ({
    label: status.name,
    type: 'checkbox' as const,
    checked: status.id === card.statusId,
    color: statusColor(status.category),
    disabled: status.id === card.statusId || busy || cannotStart(card, status.category),
    onSelect: () => { void select(status.id) }
  }))]
}
