export const CARD_BACKLOG_SECTIONS = ['inbox', 'refined', 'ready'] as const
export type CardBacklogSection = (typeof CARD_BACKLOG_SECTIONS)[number]

export const CARD_BACKLOG_DISPLAY_ORDER: CardBacklogSection[] = ['ready', 'refined', 'inbox']
export const CARD_STATUSES = ['todo', 'in_progress', 'done'] as const

export type CardStatus = (typeof CARD_STATUSES)[number]

export const CARD_TYPES = ['issue', 'task', 'epic'] as const
export type CardType = (typeof CARD_TYPES)[number]

// The board's Done column shows cards finished within this many days; the rest sits behind "Show all".
export const BOARD_DONE_RECENT_DAYS = 14

// Names and stored order of the sections every project starts with: the display order, top to bottom.
export const DEFAULT_BACKLOG_SECTIONS: { key: CardBacklogSection, name: string }[] = [
  { key: 'ready', name: 'Ready' },
  { key: 'refined', name: 'Refined' },
  { key: 'inbox', name: 'Inbox' }
]
