export const CARD_STATUSES = ['todo', 'in_progress', 'done'] as const

export type CardStatus = (typeof CARD_STATUSES)[number]

export const CARD_PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const
export type CardPriority = (typeof CARD_PRIORITIES)[number] | null

export const ISSUE_KINDS = ['story', 'bug'] as const
export type IssueKind = (typeof ISSUE_KINDS)[number] | null

export const CARD_TYPES = ['issue', 'task', 'epic'] as const
export type CardType = (typeof CARD_TYPES)[number]

// The section that feeds the board until the owner picks another (project.board_section_key).
export const DEFAULT_BOARD_SECTION_KEY = 'ready'

// The board's Done column shows cards finished within this many days; the rest sits behind "Show all".
export const BOARD_DONE_RECENT_DAYS = 14

// Longest Markdown body of one card comment version.
export const COMMENT_BODY_MAX_LENGTH = 10_000

export const REMINDER_RECURRENCES = ['daily', 'weekly', 'monthly'] as const
export type ReminderRecurrence = typeof REMINDER_RECURRENCES[number]
export const REMINDER_NOTE_MAX_LENGTH = 500
/** How many days before or after its date a relative reminder can be. */
export const REMINDER_MAX_OFFSET_DAYS = 365
