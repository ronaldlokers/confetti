import type { NotificationListResponse, NotificationResponse } from '#shared/contracts/notification'

/** The newest notifications and the unread count, loaded by the layout and shown by the bell. */
export const NOTIFICATIONS_KEY = 'notifications'
export const LATEST_NOTIFICATIONS = 5

/** The signed-in person's notifications: what the bell shows, and the changes the bell and the inbox share. */
export function useNotifications() {
  const { t } = useI18n()
  const toast = useToast()
  const { data } = useNuxtData<NotificationListResponse>(NOTIFICATIONS_KEY)
  /** Goes up whenever the list may have changed on the server. The inbox reads its pages again. */
  const version = useState('notifications-version', () => 0)
  /** Changes on their way to the server. What is read meanwhile may be out of date already. */
  const saving = useState('notifications-saving', () => 0)

  async function refresh() {
    // The last change to arrive refreshes.
    if (saving.value) return
    version.value++
    await refreshNuxtData(NOTIFICATIONS_KEY)
  }

  // The address is any text: resolving the route's type is too deep for TypeScript.
  async function save(address: string, method: 'POST' | 'PUT' | 'DELETE') {
    saving.value++
    try {
      await $fetch(address, { method })
    } catch {
      toast.add({ title: t('notifications.saveError'), color: 'error' })
    } finally {
      saving.value--
      void refresh()
    }
  }

  function setRead(notification: NotificationResponse, read: boolean) {
    if (notification.read === read) return
    if (data.value) {
      data.value = {
        ...data.value,
        items: data.value.items.map(item => item.id === notification.id ? { ...item, read } : item),
        unread: Math.max(0, data.value.unread + (read ? -1 : 1))
      }
    }
    return save(`/api/v1/notifications/${notification.id}/read`, read ? 'PUT' : 'DELETE')
  }

  function markAllRead() {
    if (data.value) data.value = { ...data.value, items: data.value.items.map(item => ({ ...item, read: true })), unread: 0 }
    return save('/api/v1/notifications/read', 'POST')
  }

  return {
    latest: computed(() => data.value?.items ?? []),
    unread: computed(() => data.value?.unread ?? 0),
    version: readonly(version),
    saving: readonly(saving),
    refresh,
    setRead,
    markAllRead
  }
}
