/** UTC keeps the server and client rendering identical; the year only shows when it is not the current one. */
export function formatDate(iso: string, locale: string) {
  const date = new Date(iso)
  return new Intl.DateTimeFormat(locale, {
    month: 'short',
    day: 'numeric',
    year: date.getUTCFullYear() === new Date().getUTCFullYear() ? undefined : 'numeric',
    timeZone: 'UTC'
  }).format(date)
}
