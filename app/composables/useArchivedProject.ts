import type { ProjectSummaryResponse } from '#shared/contracts/project'

/** The archived project the current page belongs to, set by the layout; null otherwise. Everything under it is read-only. */
export const useArchivedProject = () => useState<ProjectSummaryResponse | null>('archived-project', () => null)

/** Archives or restores a project with a toast either way; answers whether it worked. */
export function useProjectArchive() {
  const toast = useToast()
  const { t } = useI18n()
  const pending = ref(false)

  async function setArchived(project: { id: string, name: string, prefix: string }, on: boolean) {
    if (pending.value) return false
    pending.value = true
    try {
      await $fetch(`/api/v1/projects/${project.id}/${on ? 'archive' : 'restore'}`, { method: 'POST' })
      // Lists, the sidebar and the open page all depend on the archived state.
      await refreshNuxtData()
      toast.add({
        title: t(`projects.archive.${on ? 'done' : 'restored'}`, { name: project.name, prefix: project.prefix }),
        color: 'success',
        ...(on && archiveToast(t('projects.archive.undo'), () => void setArchived(project, false)))
      })
      return true
    } catch {
      const key = on ? 'error' : 'restoreError'
      toast.add({ title: t(`projects.archive.${key}.title`), description: t(`projects.archive.${key}.description`), color: 'error' })
      return false
    } finally {
      pending.value = false
    }
  }

  return { pending, setArchived }
}
