export const CARD_BACKLOG_SECTIONS = ['inbox', 'refined', 'ready'] as const
export type CardBacklogSection = (typeof CARD_BACKLOG_SECTIONS)[number]

export const CARD_BACKLOG_DISPLAY_ORDER: CardBacklogSection[] = ['ready', 'refined', 'inbox']
export const CARD_STATUSES = ['todo', 'in_progress', 'done'] as const

export type CardStatus = (typeof CARD_STATUSES)[number]
