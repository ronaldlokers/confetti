export const TIME_ZONE_COOKIE = 'tz'

/**
 * The zone dates render in. The server reads it from the cookie (UTC on a first visit) and ships it in the
 * payload, so hydration renders exactly what the server did; the browser plugin then switches to the real zone.
 */
export function useTimeZone() {
  return useState<string>('time-zone', () => resolveTimeZone(useCookie(TIME_ZONE_COOKIE).value))
}

export function useCalendarDay() {
  const zone = useTimeZone()
  return useState('calendar-day', () => dayKey(new Date().toISOString(), zone.value))
}
