import { z } from 'zod'

import { CARD_STATUSES } from '../constants/card'
import { cardResponseSchema } from './card'

export const NOTIFICATION_PAGE_SIZE = 50

export const notificationQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(NOTIFICATION_PAGE_SIZE).default(NOTIFICATION_PAGE_SIZE),
  before: z.string().min(1).max(200).optional().describe('The `nextCursor` of the page before.'),
  unread: z.literal('true').optional().describe('`true` for only the unread ones.'),
  project: z.uuid().optional().describe('Only the notifications of this project, by id. The unread count follows it.')
})

const person = z.object({ id: z.string(), name: z.string() })
// Events from before statuses had names carry only the category.
const status = z.object({ category: z.enum(CARD_STATUSES), name: z.string().nullable() })

export const notificationSchema = z.object({
  id: z.uuid(),
  /** What happened, as told to the reader. `person` says who was assigned or unassigned. */
  kind: z.enum(['mentioned', 'assigned', 'unassigned', 'commented', 'status']),
  actor: person.extend({ agent: z.boolean() }),
  person: person.nullable(),
  card: cardResponseSchema.pick({ key: true, title: true }),
  /** The comment it is about, to jump to. */
  commentId: z.uuid().nullable(),
  /** A line of plain text from the comment or description. */
  excerpt: z.string().nullable(),
  status: z.object({ from: status, to: status }).nullable(),
  read: z.boolean(),
  createdAt: z.iso.datetime(),
  /** Whether the reader watches the card and can stop: never for an archived card or project. */
  watching: z.boolean()
})

export const notificationListSchema = z.object({
  items: z.array(notificationSchema),
  nextCursor: z.string().nullable(),
  /** All unread notifications of the projects listed from, not only those on this page. */
  unread: z.int().nonnegative()
})

export type NotificationQuery = z.output<typeof notificationQuerySchema>
export type NotificationResponse = z.output<typeof notificationSchema>
export type NotificationListResponse = z.output<typeof notificationListSchema>
