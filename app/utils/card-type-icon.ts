import type { CardType } from '#shared/constants/card'

/** One icon and colour per card type, everywhere a type shows: `CardTypeIcon`, and the chips card links render as HTML. */
export const CARD_TYPE_ICONS: Record<CardType, string> = {
  epic: 'i-tabler-bolt',
  issue: 'i-tabler-bookmark',
  task: 'i-tabler-square-rounded-check'
}

export const CARD_TYPE_COLORS: Record<CardType, string> = {
  epic: 'text-type-epic',
  issue: 'text-type-issue',
  task: 'text-type-task'
}

/** The icon's classes as Nuxt Icon's CSS mode draws it, for HTML: `i-tabler-bolt` is the class `i-tabler:bolt`. */
export function typeIconClass(type: CardType) {
  return `iconify ${CARD_TYPE_ICONS[type].replace(/^i-([a-z]+)-/, 'i-$1:')} ${CARD_TYPE_COLORS[type]}`
}
