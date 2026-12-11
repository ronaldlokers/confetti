import type { BadgeProps } from '@nuxt/ui'

import type { CardStatus } from '#shared/constants/card'

/** Pill colours per card status, shared by the backlog rows and the card detail. */
export const STATUS_PILL: Record<CardStatus, string> = {
  todo: 'border border-default text-muted',
  in_progress: 'bg-progress-soft text-progress',
  done: 'bg-done text-white'
}

/** Nuxt UI colour per card status (menus, badges): in progress is the design's orange, done its purple. */
export function statusColor(status: CardStatus): NonNullable<BadgeProps['color']> {
  if (status === 'done') return 'primary'
  if (status === 'in_progress') return 'warning'
  return 'neutral'
}
