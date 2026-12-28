/** How a reminder's time and its snooze choices read, on a card and on the Today page. */
export function useReminderText() {
  const { t, locale } = useI18n()
  const timeZone = useTimeZone()

  function when(at: string, now: Date) {
    const day = dayKey(at, timeZone.value)
    const today = dayKey(now.toISOString(), timeZone.value)
    if (day === today) return t('cards.reminders.today', { time: formatTime(at, locale.value, timeZone.value) })
    return new Intl.DateTimeFormat(locale.value, {
      weekday: 'short', day: 'numeric', month: 'short', year: day.slice(0, 4) === today.slice(0, 4) ? undefined : 'numeric',
      hour: '2-digit', minute: '2-digit', timeZone: timeZone.value
    }).format(new Date(at))
  }

  function snoozeItems(now: Date, snooze: (until: string) => void, pick: () => void) {
    return [
      ...snoozePresets(now, timeZone.value).map(preset => ({
        label: t(`cards.reminders.snoozeMenu.${preset.key}`),
        hint: new Intl.DateTimeFormat(locale.value, {
          weekday: preset.key === 'laterToday' ? undefined : 'short', hour: '2-digit', minute: '2-digit', timeZone: timeZone.value
        }).format(preset.at),
        onSelect: () => snooze(preset.at.toISOString())
      })),
      { label: t('cards.reminders.snoozeMenu.pick'), hint: '', onSelect: pick }
    ]
  }

  return { when, snoozeItems }
}
