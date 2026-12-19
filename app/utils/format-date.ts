/** An IANA zone `Intl` accepts, else UTC. The zone arrives in a cookie, so it is user input. */
export function resolveTimeZone(timeZone?: string | null) {
  if (!timeZone) return 'UTC'
  try {
    const zone = new Intl.DateTimeFormat('en', { timeZone }).resolvedOptions().timeZone
    // Offsets like "+01:00" are valid for Intl, but Postgres reads them with the opposite sign: names only.
    return /^[+-]/.test(zone) ? 'UTC' : zone
  } catch {
    return 'UTC'
  }
}

const yearIn = (date: Date, timeZone: string) => new Intl.DateTimeFormat('en', { year: 'numeric', timeZone }).format(date)

/** Month and day in the given zone; the year only shows when it is not the current one in that zone. */
export function formatDate(iso: string, locale: string, timeZone?: string | null) {
  const zone = resolveTimeZone(timeZone)
  const date = new Date(iso)
  return new Intl.DateTimeFormat(locale, {
    month: 'short',
    day: 'numeric',
    year: yearIn(date, zone) === yearIn(new Date(), zone) ? undefined : 'numeric',
    timeZone: zone
  }).format(date)
}

/** Hour and minute in the given zone. */
export function formatTime(iso: string, locale: string, timeZone?: string | null) {
  return new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit', timeZone: resolveTimeZone(timeZone) }).format(new Date(iso))
}

/** The calendar day (YYYY-MM-DD) the instant falls on in the given zone. */
export function dayKey(iso: string, timeZone?: string | null) {
  return new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: resolveTimeZone(timeZone) }).format(new Date(iso))
}

/** Both dates are ISO calendar days. Comparing them directly avoids shifting the due date across zones. */
export function dueDateState(date: string, today: string, done: boolean) {
  if (date === today) return 'today'
  return !done && date < today ? 'late' : 'on'
}
