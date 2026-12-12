export const CARD_STATUSES = ['todo', 'in_progress', 'done'] as const

export type CardStatus = (typeof CARD_STATUSES)[number]

export const CARD_TYPES = ['issue', 'task', 'epic'] as const
export type CardType = (typeof CARD_TYPES)[number]

// The section whose cards the board shows (CF-458 makes this configurable per project).
export const BOARD_SECTION_KEY = 'ready'

// The board's Done column shows cards finished within this many days; the rest sits behind "Show all".
export const BOARD_DONE_RECENT_DAYS = 14
