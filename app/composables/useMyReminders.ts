import type { MyReminderResponse } from '#shared/contracts/card-reminder'

export const MY_REMINDERS_KEY = 'my-reminders'

/** Your open reminders, read again after every change signal. The Today page and the count on its icon share them. */
export function useMyReminders() {
  // Typed as any text: resolving the route's type is too deep for TypeScript.
  const address: string = '/api/v1/reminders'
  return useLazyFetch<MyReminderResponse[]>(address, { key: MY_REMINDERS_KEY, server: false, watch: [useProjectSignals()] })
}
