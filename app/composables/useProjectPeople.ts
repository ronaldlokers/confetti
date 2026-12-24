import type { MentionableListResponse, MentionablePerson } from '#shared/contracts/card'
import type { MentionTarget } from '~/utils/render-markdown'

// Shared by every description, comment and editor on the page, so their mentions need one request per project. Client-only:
// the server renders mentions with their stored name, and the first client render matches that.
const people = reactive(new Map<string, MentionablePerson[]>())
const loading = new Set<string>()

/** Everyone in a project, for mentions. `load` asks again each time, so names and members stay current. */
export function useProjectPeople(projectId: () => string | undefined) {
  const list = () => import.meta.client ? people.get(projectId() ?? '') : undefined

  return {
    list,
    async load() {
      const id = projectId()
      if (!id || loading.has(id)) return
      loading.add(id)
      try {
        people.set(id, (await $fetch<MentionableListResponse>(`/api/v1/projects/${id}/mentionable`)).items)
      } catch {
        // Mentions keep their stored name; the next mount asks again.
      } finally {
        loading.delete(id)
      }
    },
    /** Who a mention names: undefined while loading, null for someone who is not in the project. */
    person(id: string): MentionTarget | null | undefined {
      const all = list()
      const found = all?.find(person => person.id === id)
      if (!all || !found) return all && null
      const settings = `/projects/${projectId()}/settings`
      // Only Owners can open the Agents settings.
      const agentHref = all.some(person => person.you && person.role === 'owner') ? `${settings}?tab=agents` : undefined
      return { name: found.name, you: found.you, href: found.you ? '/account' : found.agent ? agentHref : `${settings}?tab=members` }
    }
  }
}
