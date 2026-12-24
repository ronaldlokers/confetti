import type { NotificationResponse } from '#shared/contracts/notification'

export const NOTIFICATION_GROUPS = ['today', 'yesterday', 'week', 'older'] as const
export type NotificationGroup = (typeof NOTIFICATION_GROUPS)[number]

const DAY = 86_400_000

/** The heading a day falls under, seen from `today` (both YYYY-MM-DD). Weeks start on Monday. */
export function notificationGroup(day: string, today: string): NotificationGroup {
  const now = Date.parse(today)
  const daysAgo = (now - Date.parse(day)) / DAY
  if (daysAgo <= 0) return 'today'
  if (daysAgo === 1) return 'yesterday'
  return daysAgo <= (new Date(now).getUTCDay() + 6) % 7 ? 'week' : 'older'
}

/** The notifications by heading, in the order they came, without empty headings. */
export function groupNotifications(items: NotificationResponse[], today: string, timeZone: string) {
  return NOTIFICATION_GROUPS
    .map(group => ({ group, items: items.filter(item => notificationGroup(dayKey(item.createdAt, timeZone), today) === group) }))
    .filter(({ items }) => items.length)
}

/** How long ago, in whole units, for the "12 min ago" texts. */
export function elapsed(iso: string, now: number) {
  const minutes = Math.max(0, Math.floor((now - Date.parse(iso)) / 60_000))
  if (minutes < 1) return { unit: 'now', count: 0 } as const
  if (minutes < 60) return { unit: 'minutes', count: minutes } as const
  if (minutes < 24 * 60) return { unit: 'hours', count: Math.floor(minutes / 60) } as const
  return { unit: 'days', count: Math.floor(minutes / 60 / 24) } as const
}
