import type { CardStatus, IssueKind } from '#shared/constants/card'
import type { AssignableListResponse, CardAssignee, CardLabelResponse, CustomFieldFilter, EpicSummaryResponse } from '#shared/contracts/card'
import type { CustomFieldListResponse } from '#shared/contracts/custom-field'
import type { LabelListResponse } from '#shared/contracts/label'
import { useProjectStore } from '~/stores/project'

type FilterKey = 'label' | 'epic' | 'status' | 'kind' | 'assignee' | 'section'
// `unspecified` is the issues without a kind.
export type KindFilter = NonNullable<IssueKind> | 'unspecified'
type FilterableCard = { labels?: CardLabelResponse[], epic?: { key: string } | null, status: CardStatus, key: string, issueKind?: IssueKind, assignees?: Pick<CardAssignee, 'id'>[] }

/**
 * The card filters shared by the backlog and the board, in the URL so they survive reload and navigation:
 * `?label=<id>`, `?epic=<key>`, `?kind=<story|bug|unspecified>`, `?assignee=<user id|me|unassigned>` and (backlog only)
 * `?status=<status>` and (table only) `?section=<key>`, each repeatable. `me` follows whoever is signed in, so a shared link works for everyone. A card matches any of the
 * values within one filter, and every filter that is set. `?archived=1` (backlog only) lists the archived issues
 * instead, which the other filters then narrow. `?field=<id>:<operator>:<value>` filters on custom fields.
 *
 * Cards do not carry every field value, so `scope` (the list being narrowed) asks the API which cards match those.
 */
export function useCardFilters(projectId: string, scope?: 'backlog' | 'board' | 'archived') {
  const route = useRoute()
  const router = useRouter()
  const values = (key: FilterKey) => computed(() => [route.query[key] ?? []].flat().filter((id): id is string => typeof id === 'string'))
  const ids = values('label')
  const epicKeys = values('epic')
  const statuses = values('status')
  const kinds = values('kind') as ComputedRef<KindFilter[]>
  const assignees = values('assignee')
  // The table only; the other views have sections or columns of their own.
  const sections = values('section')
  const me = useSessionUser()
  const archived = computed(() => route.query.archived === '1')
  const { data: fieldData, refresh: refreshFields } = useLazyFetch<CustomFieldListResponse>(`/api/v1/projects/${projectId}/custom-fields`, {
    key: `field-filter-${projectId}`,
    server: false
  })
  const customFields = computed(() => (fieldData.value?.items ?? []).filter(field => field.type !== 'url'))
  const fieldFilters = computed(() => parseFieldFilters([route.query.field ?? []].flat().map(String), fieldData.value?.items))

  const store = useProjectStore()
  const entries = computed(() => fieldFilters.value.map(fieldFilterEntry))
  const { data: matching, error: fieldError, refresh: refreshMatches } = useLazyAsyncData(
    `field-matches-${scope ?? 'none'}-${projectId}`,
    async () => {
      if (!scope || !entries.value.length) return null
      const cards = await $fetch<{ key: string }[]>(`/api/v1/projects/${projectId}/${scope === 'board' ? 'board/cards' : 'cards'}`, {
        query: { field: entries.value, ...scope === 'board' ? { done: 'all' } : {}, ...scope === 'archived' ? { archived: 'true' } : {} }
      })
      return cards.map(card => card.key)
    },
    // Again after any change to a card, here or elsewhere: its values may have changed.
    { server: false, watch: [() => entries.value.join('\n'), () => store.activityVersion, () => store.liveVersion] }
  )
  // Nothing is narrowed until the first answer is in.
  const matchingKeys = computed(() => entries.value.length && matching.value ? new Set(matching.value) : undefined)

  const count = computed(() => fieldFilters.value.length + ids.value.length + epicKeys.value.length + statuses.value.length + kinds.value.length + assignees.value.length + sections.value.length + Number(archived.value))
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
  const toggleSection = (key: string) => toggleIn('section', sections.value, key)
  const toggleArchived = () => router.replace({ query: { ...route.query, archived: archived.value ? undefined : '1' } })
  /** Replaces one field's filters. */
  const setField = (fieldId: string, next: Omit<CustomFieldFilter, 'fieldId'>[]) => {
    const all = [...fieldFilters.value.filter(filter => filter.fieldId !== fieldId), ...next.map(filter => ({ fieldId, ...filter }))]
    return router.replace({ query: { ...route.query, field: all.length ? all.map(fieldFilterEntry) : undefined } })
  }
  const clear = () => router.replace({ query: { ...route.query, field: undefined, label: undefined, epic: undefined, status: undefined, kind: undefined, assignee: undefined, section: undefined, archived: undefined } })
  const matchesAssignee = (people: Pick<CardAssignee, 'id'>[]) =>
    (assignees.value.includes('unassigned') && !people.length)
    || people.some(person => assignees.value.includes(person.id) || (person.id === me.value?.id && assignees.value.includes('me')))
  const matches = (card: FilterableCard) =>
    (!ids.value.length || !!card.labels?.some(label => ids.value.includes(label.id)))
    && (!epicKeys.value.length || (!!card.epic && epicKeys.value.includes(card.epic.key)))
    && (!statuses.value.length || statuses.value.includes(card.status))
    && (!kinds.value.length || kinds.value.includes(card.issueKind ?? 'unspecified'))
    && (!assignees.value.length || matchesAssignee(card.assignees ?? []))
    && (!matchingKeys.value || matchingKeys.value.has(card.key))

  return {
    ids, epicKeys, statuses, kinds, assignees, sections, me, archived, count, active, labels, epics, status, selected, selectedEpics,
    assignable, people, customFields, fieldFilters, fieldError, setField, refreshMatches,
    refresh: () => Promise.all([refresh(), refreshEpics(), loadAssignable(), refreshFields()]),
    toggle, toggleEpic, toggleStatus, toggleKind, toggleAssignee, toggleSection, toggleArchived, clear, matches
  }
}
