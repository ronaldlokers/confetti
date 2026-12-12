// Once hydration is done: use the browser's zone and remember it for the server's next render. Switching
// any earlier would make the first client render differ from the server HTML.
export default defineNuxtPlugin(() => {
  onNuxtReady(() => {
    const zone = resolveTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone)
    useCookie(TIME_ZONE_COOKIE, { maxAge: 60 * 60 * 24 * 365, sameSite: 'lax', path: '/' }).value = zone
    useTimeZone().value = zone
  })
})
