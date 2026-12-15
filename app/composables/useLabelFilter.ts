import type { CardLabelResponse } from '#shared/contracts/card'
import type { LabelListResponse } from '#shared/contracts/label'

/**
 * The label filter shared by the backlog and the board: label ids in the URL (`?label=<id>&label=<id>`), so it
 * survives reload and navigation; a card matches when it carries any of them.
 */
export function useLabelFilter(projectId: string) {
  const route = useRoute()
  const router = useRouter()
  const ids = computed(() => [route.query.label ?? []].flat().filter((id): id is string => typeof id === 'string'))
  const active = computed(() => ids.value.length > 0)
  // Archived labels too: one that is still assigned stays usable as a filter.
  const { data, status, refresh } = useLazyFetch<LabelListResponse>(`/api/v1/projects/${projectId}/labels`, {
    key: `label-filter-${projectId}`,
    query: { archived: 'true' }
  })
  const labels = computed(() => data.value?.items ?? [])
  const selected = computed(() => labels.value.filter(label => ids.value.includes(label.id)))

  const set = (next: string[]) => router.replace({ query: { ...route.query, label: next.length ? next : undefined } })
  const toggle = (id: string) => set(ids.value.includes(id) ? ids.value.filter(item => item !== id) : [...ids.value, id])
  const clear = () => set([])
  const matches = (card: { labels?: CardLabelResponse[] }) =>
    !active.value || !!card.labels?.some(label => ids.value.includes(label.id))

  return { ids, active, labels, status, refresh, selected, toggle, clear, matches }
}
