// Once hydration is done: use the browser's zone and remember it for the server's next render. Switching
// any earlier would make the first client render differ from the server HTML.
export default defineNuxtPlugin(() => {
  const today = useCalendarDay()
  onNuxtReady(() => {
    const zone = resolveTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone)
    useCookie(TIME_ZONE_COOKIE, { maxAge: 60 * 60 * 24 * 365, sameSite: 'lax', path: '/' }).value = zone
    useTimeZone().value = zone

    // Keep an open board current across local midnight and after a sleeping tab resumes.
    function refreshDay() {
      today.value = dayKey(new Date().toISOString(), zone)
    }
    refreshDay()
    window.setInterval(refreshDay, 60_000)
    document.addEventListener('visibilitychange', refreshDay)
  })
})
