import { apiError } from '#server/utils/api-error'

const WINDOW_MS = 60_000
const MAX_SEARCHES = 30
const searches = new Map<string, number[]>()

/**
 * Answers 429 after too many people searches from one person in a minute.
 * shortcut: counted in this process only, upgrade to a shared store when the app runs on several instances.
 */
export function limitPeopleSearches(userId: string, now = Date.now()) {
  const recent = (searches.get(userId) ?? []).filter(at => now - at < WINDOW_MS)
  if (recent.length >= MAX_SEARCHES) throw apiError(429, 'Too many searches, try again in a minute')
  searches.set(userId, [...recent, now])
}
