import { useProjectStore } from '~/stores/project'

/** Archives or restores an issue with a toast either way; answers whether it worked. One request at a time. */
export function useCardArchive() {
  const store = useProjectStore()
  const toast = useToast()
  const { t } = useI18n()
  const pending = ref(false)

  async function setArchived(key: string, title: string, on: boolean) {
    if (pending.value) return false
    pending.value = true
    try {
      await store.setArchived(key, on)
      // Undo restores through the same path, so the item comes back exactly as it was.
      toast.add({
        title: t(`cards.detail.archive.${on ? 'done' : 'restored'}`, { key, title }),
        color: 'success',
        ...(on && archiveToast(t('cards.detail.archive.undo'), () => void setArchived(key, title, false)))
      })
      return true
    } catch {
      const error = on ? 'error' : 'restoreError'
      toast.add({
        title: t(`cards.detail.archive.${error}.title`),
        description: t(`cards.detail.archive.${error}.description`),
        color: 'error'
      })
      return false
    } finally {
      pending.value = false
    }
  }

  return { pending, setArchived }
}
