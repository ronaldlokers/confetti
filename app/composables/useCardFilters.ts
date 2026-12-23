import type { CardStatus, IssueKind } from '#shared/constants/card'
import type { AssignableListResponse, CardAssignee, CardLabelResponse, EpicSummaryResponse } from '#shared/contracts/card'
import type { LabelListResponse } from '#shared/contracts/label'

type FilterKey = 'label' | 'epic' | 'status' | 'kind' | 'assignee'
// `unspecified` is the issues without a kind.
export type KindFilter = NonNullable<IssueKind> | 'unspecified'
type FilterableCard = { labels?: CardLabelResponse[], epic?: { key: string } | null, status: CardStatus, issueKind?: IssueKind, assignees?: Pick<CardAssignee, 'id'>[] }

/**
 * The card filters shared by the backlog and the board, in the URL so they survive reload and navigation:
 * `?label=<id>`, `?epic=<key>`, `?kind=<story|bug|unspecified>`, `?assignee=<user id|me|unassigned>` and (backlog only)
 * `?status=<status>`, each repeatable. `me` follows whoever is signed in, so a shared link works for everyone. A card matches any of the
 * values within one filter, and every filter that is set. `?archived=1` (backlog only) lists the archived issues
 * instead, which the other filters then narrow.
 */
export function useCardFilters(projectId: string) {
  const route = useRoute()
  const router = useRouter()
  const values = (key: FilterKey) => computed(() => [route.query[key] ?? []].flat().filter((id): id is string => typeof id === 'string'))
  const ids = values('label')
  const epicKeys = values('epic')
  const statuses = values('status')
  const kinds = values('kind') as ComputedRef<KindFilter[]>
  const assignees = values('assignee')
  const me = useSessionUser()
  const archived = computed(() => route.query.archived === '1')
  const count = computed(() => ids.value.length + epicKeys.value.length + statuses.value.length + kinds.value.length + assignees.value.length + Number(archived.value))
  const active = computed(() => count.value > 0)
  // Client-only: on the server these requests would hold back the render, long enough for the backlog or board
  // cards (loaded without waiting) to land in the server HTML but not in the client's first render, a hydration
  // mismatch. Archived labels too: one that is still assigned stays usable as a filter.
  const { data, status, refresh } = useLazyFetch<LabelListResponse>(`/api/v1/projects/${projectId}/labels`, {
    key: `label-filter-${projectId}`,
    query: { archived: 'true' },
    server: false
  })
  const { data: epicData, refresh: refreshEpics } = useLazyFetch<EpicSummaryResponse[]>(`/api/v1/projects/${projectId}/epics`, {
    key: `epic-filter-${projectId}`,
    server: false
  })
  // The people who can be assigned, Members and up only (Viewers are refused it): fetched with the menu, or at once
  // when the URL names someone, for their name. People on the cards fill in what is missing.
  const { canEdit } = useProjectAccess()
  const { data: assignableData, execute: executeAssignable } = useLazyFetch<AssignableListResponse>(`/api/v1/projects/${projectId}/assignees`, {
    key: `assignee-filter-${projectId}`,
    server: false,
    immediate: false
  })
  const loadAssignable = () => canEdit.value ? executeAssignable() : Promise.resolve()
  if (import.meta.client && assignees.value.some(value => value !== 'me' && value !== 'unassigned')) void loadAssignable()
  const assignable = computed(() => assignableData.value?.items)
  // Everyone the filter can name, by id: the assignable people, and the people on the cards (all a Viewer gets).
  const people = (onCards: CardAssignee[]) => new Map<string, CardAssignee>([...onCards, ...assignable.value ?? []].map(person => [person.id, person]))
  const labels = computed(() => data.value?.items ?? [])
  const epics = computed(() => epicData.value ?? [])
  const selected = computed(() => labels.value.filter(label => ids.value.includes(label.id)))
  // An epic not (yet) loaded still shows as a chip, by its key.
  const selectedEpics = computed(() => epicKeys.value.map(key => ({ key, title: epics.value.find(epic => epic.key === key)?.title ?? key })))

  const set = (key: FilterKey, next: string[]) => router.replace({ query: { ...route.query, [key]: next.length ? next : undefined } })
  const toggleIn = (key: FilterKey, list: string[], value: string) =>
    set(key, list.includes(value) ? list.filter(item => item !== value) : [...list, value])
  const toggle = (id: string) => toggleIn('label', ids.value, id)
  const toggleEpic = (key: string) => toggleIn('epic', epicKeys.value, key)
  const toggleStatus = (value: CardStatus) => toggleIn('status', statuses.value, value)
  const toggleKind = (value: KindFilter) => toggleIn('kind', kinds.value, value)
  const toggleAssignee = (value: string) => toggleIn('assignee', assignees.value, value)
  const toggleArchived = () => router.replace({ query: { ...route.query, archived: archived.value ? undefined : '1' } })
  const clear = () => router.replace({ query: { ...route.query, label: undefined, epic: undefined, status: undefined, kind: undefined, assignee: undefined, archived: undefined } })
  const matchesAssignee = (people: Pick<CardAssignee, 'id'>[]) =>
    (assignees.value.includes('unassigned') && !people.length)
    || people.some(person => assignees.value.includes(person.id) || (person.id === me.value?.id && assignees.value.includes('me')))
  const matches = (card: FilterableCard) =>
    (!ids.value.length || !!card.labels?.some(label => ids.value.includes(label.id)))
    && (!epicKeys.value.length || (!!card.epic && epicKeys.value.includes(card.epic.key)))
    && (!statuses.value.length || statuses.value.includes(card.status))
    && (!kinds.value.length || kinds.value.includes(card.issueKind ?? 'unspecified'))
    && (!assignees.value.length || matchesAssignee(card.assignees ?? []))

  return {
    ids, epicKeys, statuses, kinds, assignees, me, archived, count, active, labels, epics, status, selected, selectedEpics,
    assignable, people,
    refresh: () => Promise.all([refresh(), refreshEpics(), loadAssignable()]),
    toggle, toggleEpic, toggleStatus, toggleKind, toggleAssignee, toggleArchived, clear, matches
  }
}
