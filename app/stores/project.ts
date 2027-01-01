import { defineStore } from 'pinia'
import { computed, watch } from 'vue'

import { DEFAULT_BOARD_SECTION_KEY, type CardPriority, type CardStatus } from '#shared/constants/card'
import type {
  BoardDoneFilter,
  CardDetailResponse,
  CardResponse,
  CardSummaryResponse,
  CreateCardInput,
  MoveCardInput,
  UpdateCardInput
} from '#shared/contracts/card'
import type { ProjectMode, SectionType } from '#shared/constants/project'
import type { ProjectStatusResponse } from '#shared/contracts/status'
import type { CustomFieldResponse, CustomFieldValue } from '#shared/contracts/custom-field'
import type { SectionListResponse, SectionResponse, StartSprintInput } from '#shared/contracts/section'
import { postOnce } from '../utils/post-once'

export type ProjectStoreError = {
  message: string
  statusCode?: number
  statusMessage?: string
}

type DeletedSection = NonNullable<SectionListResponse['deleted']>[number]

type ProjectState = {
  boardSectionKey: string
  mode: ProjectMode
  sections: SectionResponse[]
  deletedSections: DeletedSection[]
  cards: CardSummaryResponse[]
  boardCards: CardSummaryResponse[]
  details: Record<string, CardDetailResponse>
  sectionsLoaded: boolean
  loaded: boolean
  boardLoaded: boolean
  boardDone: BoardDoneFilter
  error?: ProjectStoreError
  boardError?: ProjectStoreError
}

type BoardMoveInput = {
  /** A status id of the project. */
  status: string
  beforeCardKey: string | null
}

export const useProjectStore = defineStore('project', () => {
  const requestFetch = useRequestFetch()
  const toast = useToast()
  const { t } = useI18n()
  // A role can change while a page is open: say so, and reload the project list so the buttons follow the new role.
  const notifyRoleRefused = () => {
    toast.add({ title: t('projects.roles.refused.title'), description: t('projects.roles.refused.description'), color: 'error' })
    void refreshNuxtData(['sidebar-projects', 'archived-projects'])
  }
  // Reloading or closing the tab while a save is in flight would lose it, so the browser asks first.
  const savesInFlight = ref(0)
  let savesStarted = 0
  const warnUnsaved = (event: BeforeUnloadEvent) => event.preventDefault()
  const apiFetch = (async (url: string, options?: { method?: string }) => {
    const save = !!options?.method && options.method !== 'GET'
    if (save) {
      savesStarted++
      if (savesInFlight.value++ === 0 && import.meta.client) window.addEventListener('beforeunload', warnUnsaved)
    }
    try {
      return await requestFetch(url, options as never)
    } catch (error) {
      if ((error as { statusCode?: number }).statusCode === 403) notifyRoleRefused()
      throw error
    } finally {
      if (save && --savesInFlight.value === 0 && import.meta.client) window.removeEventListener('beforeunload', warnUnsaved)
    }
  }) as typeof requestFetch
  const projectId = ref<string>()
  /** The project's backlog sections in stored order (top to bottom). */
  const sections = ref<SectionResponse[]>([])
  /** Deleted sections and completed sprints remain available for history. */
  const deletedSections = ref<DeletedSection[]>([])
  const sectionsLoaded = ref(false)
  const hasPastSprints = computed(() => deletedSections.value.some(item => item.completed))
  /** The key of the section that feeds the board; 'ready' until the sections are loaded. */
  const boardSectionKey = ref(DEFAULT_BOARD_SECTION_KEY)
  /** Kanban until the sections are loaded; in sprint mode the active sprint feeds the board, not boardSectionKey. */
  const mode = ref<ProjectMode>('kanban')
  /** The section that feeds the board right now (pinned on top): the chosen one in kanban, the active sprint in sprint mode, none without one. */
  const activeSprint = computed(() => mode.value === 'sprints' ? sections.value.find(item => item.sprintState === 'active') : undefined)
  const pinnedSectionKey = computed(() => mode.value === 'kanban' ? boardSectionKey.value : activeSprint.value?.key)
  const cards = ref<CardSummaryResponse[]>([])
  const boardCards = ref<CardSummaryResponse[]>([])
  const sprintDone = computed(() => boardCards.value.filter(item => item.status === 'done').length)
  const details = ref<Record<string, CardDetailResponse>>({})
  const loading = ref(false)
  const error = ref<ProjectStoreError>()
  const loaded = ref(false)
  const boardLoading = ref(false)
  const boardError = ref<ProjectStoreError>()
  const boardLoaded = ref(false)
  /** `recent`: Done holds the last 14 days; `all` also the older cards. */
  const boardDone = ref<BoardDoneFilter>('recent')
  /** Each project's statuses in board order; the board columns and the card status menu. */
  const statusesByProject = ref<Record<string, ProjectStatusResponse[]>>({})
  const statusesOf = (id?: string) => (id && statusesByProject.value[id]) || []
  const findStatus = (value?: string) => Object.values(statusesByProject.value).flat().find(item => item.id === value)
  async function loadStatuses(id: string) {
    const { items } = await apiFetch<{ items: ProjectStatusResponse[] }>(`/api/v1/projects/${id}/statuses`)
    statusesByProject.value = { ...statusesByProject.value, [id]: items }
    return items
  }
  const projectStates = new Map<string, ProjectState>()
  let requestVersion = 0
  let requestController: AbortController | undefined
  let boardRequestVersion = 0
  let boardRequestController: AbortController | undefined
  let detailRequestVersion = 0
  let detailRequestController: AbortController | undefined
  const mutationVersions = new Map<string, number>()
  /** Bumped after every successful card mutation so open activity timelines refetch. */
  const activityVersion = ref(0)
  /** Bumped when the open pages were brought up to date with changes from elsewhere. */
  const liveVersion = ref(0)
  /** The card whose details are on screen, which live updates keep current. */
  const openCardKey = ref<string>()
  /** The last card created in this tab, unlike cards that live updates bring in. */
  const createdCardKey = ref<string>()

  function toStoreError(cause: unknown): ProjectStoreError {
    if (cause && typeof cause === 'object') {
      const value = cause as Partial<ProjectStoreError>
      return {
        message: value.statusMessage ?? value.message ?? 'Request failed',
        statusCode: value.statusCode,
        statusMessage: value.statusMessage
      }
    }

    return { message: 'Request failed' }
  }

  function cancelRequest() {
    requestController?.abort()
    requestController = undefined
    requestVersion += 1
    loading.value = false
  }

  function cancelDetailRequest() {
    detailRequestController?.abort()
    detailRequestController = undefined
    detailRequestVersion += 1
  }

  function cancelBoardRequest() {
    boardRequestController?.abort()
    boardRequestController = undefined
    boardRequestVersion += 1
    boardLoading.value = false
  }

  function saveProjectState() {
    if (!projectId.value) return
    projectStates.set(projectId.value, {
      boardSectionKey: boardSectionKey.value,
      mode: mode.value,
      sections: sections.value,
      deletedSections: deletedSections.value,
      sectionsLoaded: sectionsLoaded.value,
      cards: cards.value,
      boardCards: boardCards.value,
      details: details.value,
      loaded: loaded.value,
      boardLoaded: boardLoaded.value,
      boardDone: boardDone.value,
      error: error.value,
      boardError: boardError.value
    })
  }

  function reset(nextProjectId: string) {
    if (projectId.value === nextProjectId) return
    cancelRequest()
    cancelBoardRequest()
    cancelDetailRequest()
    saveProjectState()
    projectId.value = nextProjectId
    const state = projectStates.get(nextProjectId)
    sections.value = state?.sections ?? []
    deletedSections.value = state?.deletedSections ?? []
    sectionsLoaded.value = state?.sectionsLoaded ?? false
    boardSectionKey.value = state?.boardSectionKey ?? DEFAULT_BOARD_SECTION_KEY
    mode.value = state?.mode ?? 'kanban'
    cards.value = state?.cards ?? []
    boardCards.value = state?.boardCards ?? []
    details.value = state?.details ?? {}
    loading.value = false
    loaded.value = state?.loaded ?? false
    boardLoaded.value = state?.boardLoaded ?? false
    boardDone.value = state?.boardDone ?? 'recent'
    error.value = state?.error
    boardError.value = state?.boardError
  }

  function loadedCards() {
    return [...cards.value, ...boardCards.value, ...Object.values(details.value).flatMap(detail => [detail, ...detail.tasks])]
  }

  // Keep the loaded lists and parent task controls in sync even when a blocker is outside the current view.
  function syncBlocker(key: string, active: boolean) {
    for (const item of loadedCards()) {
      const blocker = item.blockers?.find(entry => entry.key === key)
      if (blocker) blocker.active = active
    }
  }

  function updateBlockers(target: string, source: string, active: boolean | null) {
    for (const item of loadedCards()) {
      if (item.key !== target) continue
      item.blockers = (item.blockers ?? []).filter(entry => entry.key !== source)
      if (active !== null) item.blockers.push({ key: source, active })
    }
  }

  function upsertCard(card: CardResponse | CardDetailResponse | CardSummaryResponse) {
    const summary: CardSummaryResponse = {
      id: card.id,
      key: card.key,
      type: card.type,
      ...(card.blockers && { blockers: card.blockers }),
      estimate: card.estimate,
      dueDate: card.dueDate,
      priority: card.priority,
      issueKind: card.issueKind,
      cardType: card.cardType,
      parentCardId: card.parentCardId,
      parentCardKey: card.parentCardKey,
      title: card.title,
      backlogSection: card.backlogSection,
      status: card.status,
      statusId: card.statusId,
      statusName: card.statusName,
      rank: card.rank,
      createdAt: card.createdAt,
      updatedAt: card.updatedAt,
      ...('tasks' in card ? { hasSubtasks: card.tasks.length > 0 } : {}),
      ...('epic' in card ? { epic: card.epic } : {}),
      ...('labels' in card ? { labels: card.labels } : {}),
      ...('assignees' in card ? { assignees: card.assignees } : {})
    }
    const index = cards.value.findIndex(item => item.id === card.id)
    const boardIndex = boardCards.value.findIndex(item => item.id === card.id)
    if (summary.type === 'issue' && summary.backlogSection === pinnedSectionKey.value) {
      boardCards.value = boardIndex < 0
        ? [...boardCards.value, { ...cards.value[index], ...summary }]
        : boardCards.value.map(item => item.id === card.id ? { ...item, ...summary } : item)
    } else if (boardIndex >= 0) {
      boardCards.value = boardCards.value.filter(item => item.id !== card.id)
    }
    details.value = Object.fromEntries(
      Object.entries(details.value).map(([key, detail]) => [
        key,
        (detail.tasks ?? []).some(task => task.id === summary.id)
          ? { ...detail, tasks: (detail.tasks ?? []).map(task => task.id === summary.id ? { ...task, ...summary } : task) }
          : detail
      ])
    )
    if (summary.type !== 'issue' || summary.status === 'done') {
      if (index >= 0) cards.value = cards.value.filter(item => item.id !== card.id)
      if (summary.type === 'epic') {
        const renameEpic = (item: CardSummaryResponse) => item.epic?.key === summary.key
          ? { ...item, epic: { key: summary.key, title: summary.title } }
          : item
        cards.value = cards.value.map(renameEpic)
        boardCards.value = boardCards.value.map(renameEpic)
      }
      return
    }
    if (index < 0) {
      cards.value = [...cards.value, summary]
    } else {
      cards.value = cards.value.map(item => item.id === card.id ? { ...item, ...summary } : item)
    }
  }

  async function loadBoard(nextProjectId: string) {
    reset(nextProjectId)
    if (boardLoaded.value || boardLoading.value) return

    const controller = new AbortController()
    boardRequestController = controller
    const currentRequest = ++boardRequestVersion
    boardLoading.value = true
    boardError.value = undefined
    try {
      // The sections come along: the board names the section it shows, and moves keep its key.
      const [summaries] = await Promise.all([
        apiFetch<CardSummaryResponse[]>(`/api/v1/projects/${nextProjectId}/board/cards`, {
          query: boardDone.value === 'all' ? { done: 'all' } : undefined,
          signal: controller.signal
        }),
        loadSections(nextProjectId)
      ])
      if (projectId.value !== nextProjectId || boardRequestVersion !== currentRequest) return
      boardCards.value = summaries
      boardLoaded.value = true
    } catch (cause) {
      if (projectId.value === nextProjectId && boardRequestVersion === currentRequest) {
        boardError.value = toStoreError(cause)
      }
      throw cause
    } finally {
      if (projectId.value === nextProjectId && boardRequestVersion === currentRequest) {
        boardLoading.value = false
      }
      if (boardRequestController === controller) boardRequestController = undefined
    }
  }

  // Done is filtered on the server, so switching between recent and all is a new request.
  async function setBoardDone(done: BoardDoneFilter) {
    if (!projectId.value || boardDone.value === done) return
    cancelBoardRequest()
    boardDone.value = done
    boardLoaded.value = false
    await loadBoard(projectId.value)
  }

  /** Fetches the project's sections once; they are the names and order every section label comes from. */
  async function loadSections(nextProjectId: string) {
    reset(nextProjectId)
    if (sectionsLoaded.value) return

    const list = await apiFetch<SectionListResponse>(`/api/v1/projects/${nextProjectId}/sections`)
    if (projectId.value !== nextProjectId) return
    applySections(list)
  }

  function applySections({ items, deleted, boardSectionKey: feedKey, mode: projectMode }: SectionListResponse) {
    sections.value = items
    boardSectionKey.value = feedKey ?? DEFAULT_BOARD_SECTION_KEY
    mode.value = projectMode ?? 'kanban'
    deletedSections.value = deleted ?? []
    sectionsLoaded.value = true
  }

  /**
   * Makes a section the one that feeds the board; it moves to the top. The cards of the board and the backlog
   * are loaded again the next time they are shown.
   */
  async function changeBoardSection(nextProjectId: string, sectionKey: string) {
    reset(nextProjectId)
    const { items, boardSectionKey: feedKey } = await apiFetch<SectionListResponse>(`/api/v1/projects/${nextProjectId}/board`, {
      method: 'PATCH',
      body: { sectionKey }
    })
    if (projectId.value !== nextProjectId) return
    sections.value = items
    sectionsLoaded.value = true
    boardSectionKey.value = feedKey ?? sectionKey
    cards.value = []
    boardCards.value = []
    details.value = {}
    loaded.value = false
    boardLoaded.value = false
    activityVersion.value += 1
  }

  /**
   * Switches between kanban and sprints. The sections come back in their order (going to kanban puts the feed
   * section on top again); the cards of the board and the backlog are loaded again the next time they are shown.
   */
  async function changeMode(nextProjectId: string, nextMode: ProjectMode) {
    reset(nextProjectId)
    const { items, boardSectionKey: feedKey } = await apiFetch<SectionListResponse>(`/api/v1/projects/${nextProjectId}/mode`, {
      method: 'PATCH',
      body: { mode: nextMode }
    })
    if (projectId.value !== nextProjectId) return
    sections.value = items
    sectionsLoaded.value = true
    mode.value = nextMode
    boardSectionKey.value = feedKey ?? boardSectionKey.value
    cards.value = []
    boardCards.value = []
    details.value = {}
    loaded.value = false
    boardLoaded.value = false
    activityVersion.value += 1
  }

  function applySectionOrder(ordered: SectionResponse[]) {
    sections.value = ordered
    const positionOf = new Map(ordered.map(item => [item.key, item.position]))
    const slots = cards.value.map(item => item.rank).toSorted((a, b) => a - b)
    cards.value = cards.value.toSorted((a, b) => a.rank - b.rank)
      .toSorted((a, b) => (positionOf.get(a.backlogSection) ?? 0) - (positionOf.get(b.backlogSection) ?? 0))
      .map((item, rankIndex) => ({ ...item, rank: slots[rankIndex]! }))
  }

  async function startSprint(nextProjectId: string, key: string, input: StartSprintInput) {
    const { items } = await apiFetch<SectionListResponse>(
      `/api/v1/projects/${nextProjectId}/sections/${encodeURIComponent(key)}/start`,
      { method: 'POST', body: input }
    )
    if (projectId.value !== nextProjectId) return
    applySectionOrder(items)
    cancelBoardRequest()
    boardCards.value = []
    boardLoaded.value = false
    details.value = {}
    activityVersion.value++
  }

  /** Makes a section a list or a planned sprint. */
  async function changeSectionType(nextProjectId: string, key: string, type: SectionType) {
    reset(nextProjectId)
    const changed = await apiFetch<SectionResponse>(
      `/api/v1/projects/${nextProjectId}/sections/${encodeURIComponent(key)}/type`,
      { method: 'PATCH', body: { type } }
    )
    if (projectId.value === nextProjectId) {
      sections.value = sections.value.map(item => item.key === key ? { ...item, type: changed.type, sprintState: changed.sprintState } : item)
      activityVersion.value += 1
    }
    return changed
  }

  /** The stored name of a section, deleted ones included; the key itself when it is unknown (or not loaded yet). */
  function sectionName(key: string) {
    return (sections.value.find(item => item.key === key) ?? deletedSections.value.find(item => item.key === key))?.name ?? key
  }

  /** Adds an empty section (the server places it above Inbox) and shows it without a reload. */
  async function addSection(nextProjectId: string, name: string, type?: SectionType) {
    reset(nextProjectId)
    const created = await apiFetch<SectionResponse>(`/api/v1/projects/${nextProjectId}/sections`, { method: 'POST', body: { name, type } })
    if (projectId.value !== nextProjectId) return created
    sections.value = [
      ...sections.value.map(item => item.position >= created.position ? { ...item, position: item.position + 1 } : item),
      created
    ].sort((a, b) => a.position - b.position)
    return created
  }

  /** Renames a section: the name changes, the key and the cards in it do not. */
  async function renameSection(nextProjectId: string, key: string, name: string) {
    reset(nextProjectId)
    const renamed = await apiFetch<SectionResponse>(
      `/api/v1/projects/${nextProjectId}/sections/${encodeURIComponent(key)}`,
      { method: 'PATCH', body: { name } }
    )
    if (projectId.value === nextProjectId) {
      sections.value = sections.value.map(item => item.key === key ? { ...item, name: renamed.name } : item)
    }
    return renamed
  }

  /**
   * Deletes a section; its cards go to the end of `destinationKey` (none needed for an empty one). No optimistic
   * update: the sections and the cards are taken from the server afterwards, since the cards were renumbered.
   */
  async function deleteSection(nextProjectId: string, key: string, destinationKey?: string) {
    reset(nextProjectId)
    const name = sectionName(key)
    const { items } = await apiFetch<SectionListResponse>(
      `/api/v1/projects/${nextProjectId}/sections/${encodeURIComponent(key)}`,
      { method: 'DELETE', query: destinationKey ? { destinationKey } : undefined }
    )
    if (projectId.value !== nextProjectId) return
    await removeSection(key, name, items)
  }

  async function completeSprint(nextProjectId: string, key: string, destinationKey?: string) {
    const name = sectionName(key)
    const { items } = await apiFetch<SectionListResponse>(
      `/api/v1/projects/${nextProjectId}/sections/${encodeURIComponent(key)}/complete`,
      { method: 'POST', body: { destinationKey } }
    )
    if (projectId.value !== nextProjectId) return
    await removeSection(key, name, items)
  }

  async function removeSection(key: string, name: string, items: SectionResponse[]) {
    cancelBoardRequest()
    const completed = activeSprint.value?.key === key
    sections.value = items
    deletedSections.value = [...deletedSections.value, { key, name, completed }]
    details.value = {}
    boardCards.value = []
    boardLoaded.value = mode.value === 'sprints' && !activeSprint.value
    activityVersion.value++
    await refresh()
  }

  /**
   * Moves a section above `beforeKey` (to the bottom for null). The order shows at once, cards follow their
   * section, and a failed request puts everything back and rethrows. Card ranks are renumbered like the server does.
   */
  async function moveSection(nextProjectId: string, key: string, beforeKey: string | null) {
    reset(nextProjectId)
    const previousSections = sections.value
    const previousCards = cards.value
    const moved = previousSections.find(item => item.key === key)
    // The section that feeds the board stays on top.
    if (!moved || beforeKey === key || key === pinnedSectionKey.value || beforeKey === pinnedSectionKey.value) return
    const others = previousSections.filter(item => item.key !== key)
    const index = beforeKey === null ? others.length : others.findIndex(item => item.key === beforeKey)
    if (index < 0) return
    const ordered = [...others.slice(0, index), moved, ...others.slice(index)].map((item, position) => ({ ...item, position }))
    if (ordered.every((item, position) => item.key === previousSections[position]!.key)) return

    applySectionOrder(ordered)
    try {
      const { items } = await apiFetch<SectionListResponse>(
        `/api/v1/projects/${nextProjectId}/sections/${encodeURIComponent(key)}/position`,
        { method: 'PATCH', body: { beforeKey } }
      )
      if (projectId.value === nextProjectId) sections.value = items
    } catch (cause) {
      if (projectId.value === nextProjectId) {
        sections.value = previousSections
        cards.value = previousCards
      }
      throw cause
    }
  }

  async function load(nextProjectId: string) {
    reset(nextProjectId)
    if (loaded.value || loading.value) return

    const controller = new AbortController()
    requestController = controller
    const currentRequest = ++requestVersion
    loading.value = true
    error.value = undefined
    try {
      const [summaries] = await Promise.all([
        apiFetch<CardSummaryResponse[]>(`/api/v1/projects/${nextProjectId}/cards`, { signal: controller.signal }),
        loadSections(nextProjectId)
      ])
      if (projectId.value !== nextProjectId || requestVersion !== currentRequest) return
      cards.value = summaries
      loaded.value = true
    } catch (cause) {
      if (projectId.value === nextProjectId && requestVersion === currentRequest) {
        error.value = toStoreError(cause)
      }
      throw cause
    } finally {
      if (projectId.value === nextProjectId && requestVersion === currentRequest) {
        loading.value = false
      }
      if (requestController === controller) requestController = undefined
    }
  }

  async function refresh() {
    if (!projectId.value) return
    cancelRequest()
    loading.value = false
    loaded.value = false
    try {
      await load(projectId.value)
      return true
    } catch {
      return false
    }
  }

  async function loadCard(key: string) {
    cancelDetailRequest()
    const controller = new AbortController()
    detailRequestController = controller
    const currentRequest = ++detailRequestVersion
    try {
      const card = await apiFetch<CardDetailResponse>(`/api/v1/cards/${encodeURIComponent(key)}`, {
        signal: controller.signal
      })
      if (detailRequestVersion !== currentRequest) return card
      reset(card.project.id)
      upsertCard(card)
      details.value = { ...details.value, [card.key]: card }
      // Awaited so the server render already shows stored section names; a failure falls back to keys.
      await loadSections(card.project.id).catch(() => undefined)
      return card
    } finally {
      if (detailRequestController === controller) detailRequestController = undefined
    }
  }

  /** Keeps every loaded epic's issue list in step after an issue joins, leaves or moves between epics. */
  function syncEpicIssues(issue: CardSummaryResponse) {
    details.value = Object.fromEntries(Object.entries(details.value).map(([key, detail]) => {
      if (detail.type !== 'epic') return [key, detail]
      const others = detail.issues.filter(item => item.id !== issue.id)
      const issues = issue.epic?.key === key ? [...others, issue].sort((a, b) => a.rank - b.rank) : others
      return [key, { ...detail, issues }]
    }))
  }

  async function assignEpic(key: string, epicKey: string | null) {
    const updated = await apiFetch<CardDetailResponse>(`/api/v1/cards/${encodeURIComponent(key)}/epic`, {
      method: 'PATCH', body: { epicKey }
    })
    const updateEpic = (card: CardSummaryResponse) => card.id === updated.id ? { ...card, epic: updated.epic } : card
    cards.value = cards.value.map(updateEpic)
    boardCards.value = boardCards.value.map(updateEpic)
    syncEpicIssues({ ...updated, epic: updated.epic })
    activityVersion.value++
    const current = details.value[key]
    if (!current || current.id !== updated.id) return
    details.value = {
      ...details.value,
      [key]: { ...current, epic: updated.epic }
    }
  }

  /** A new type can move the card to another level, so everything shown is read again rather than patched. */
  async function changeCardType(key: string, changedProjectId: string, input: Pick<UpdateCardInput, 'cardTypeId' | 'parentKey'>) {
    await apiFetch(`/api/v1/cards/${encodeURIComponent(key)}`, { method: 'PATCH', body: input })
    activityVersion.value++
    sync(changedProjectId)
  }

  /**
   * Adds or removes a label on the cached card detail at once, then saves it; a failed save undoes the change and
   * rethrows. The response is not applied, so a slow answer cannot undo a later toggle of another label.
   */
  async function setCardLabel(key: string, label: CardDetailResponse['labels'][number], assigned: boolean) {
    const update = (add: boolean) => {
      const current = details.value[key]
      if (!current) return
      const labels = current.labels.filter(item => item.id !== label.id)
      if (add) labels.push(label)
      labels.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
      details.value = { ...details.value, [key]: { ...current, labels } }
      // Board and backlog cards carry the same labels (shown, and filtered on), so a change shows there at once.
      boardCards.value = boardCards.value.map(item => item.key === key ? { ...item, labels } : item)
      cards.value = cards.value.map(item => item.key === key ? { ...item, labels } : item)
    }
    update(assigned)
    try {
      await apiFetch(`/api/v1/cards/${encodeURIComponent(key)}/labels/${label.id}`, { method: assigned ? 'PUT' : 'DELETE' })
    } catch (error) {
      update(!assigned)
      throw error
    }
  }

  // Watcher requests run one after another, so an older answer never replaces a newer one.
  let watcherRequests: Promise<unknown> = Promise.resolve()

  function applyWatchers(key: string, method: 'GET' | 'PUT' | 'DELETE') {
    const path = `/api/v1/cards/${encodeURIComponent(key)}`
    const request = watcherRequests.then(async () => {
      const { watchers } = await apiFetch<CardDetailResponse>(method === 'GET' ? path : `${path}/watch`, { method })
      const current = details.value[key]
      if (current) details.value = { ...details.value, [key]: { ...current, watchers } }
    })
    watcherRequests = request.catch(() => undefined)
    return request
  }

  /** Watches the card for the signed-in person, or stops; rejects when saving fails. */
  const setWatching = (key: string, watching: boolean) => applyWatchers(key, watching ? 'PUT' : 'DELETE')

  /** Reads the watchers again after a change that adds or ends an automatic reason. A failure keeps the old list. */
  const refreshWatchers = (key: string) => applyWatchers(key, 'GET').catch(() => undefined)

  async function createCard(
    nextProjectId: string,
    input: Pick<CreateCardInput, 'title' | 'backlogSection' | 'epicKey' | 'estimate' | 'cardTypeId' | 'priority' | 'dueDate'> & Partial<Pick<CreateCardInput, 'description'>>
  ) {
    const { epicKey } = input
    cancelRequest()
    reset(nextProjectId)
    const card = await postOnce<CardResponse>(`/api/v1/projects/${nextProjectId}/cards`, input, apiFetch)
    upsertCard(card)
    createdCardKey.value = card.key
    if (epicKey) {
      const epic = details.value[epicKey]
      syncEpicIssues({ ...card, epic: { key: epicKey, title: epic?.title ?? epicKey } })
    }
    return card
  }

  /** The status fields a card takes on when it moves to `value` (a status id, name or category). */
  function statusFields(value: string): { status: CardStatus, statusId?: string, statusName?: string } {
    const found = findStatus(value)
    return found
      ? { status: found.category, statusId: found.id, statusName: found.name }
      : { status: value as CardStatus }
  }

  async function updateCard(key: string, input: Omit<UpdateCardInput, 'customFields'>) {
    cancelRequest()
    const mutationVersion = (mutationVersions.get(key) ?? 0) + 1
    mutationVersions.set(key, mutationVersion)
    const previousCards = cards.value
    const previousDetails = details.value
    const previousBoard = boardCards.value
    const target = input.status === undefined ? undefined : statusFields(input.status)
    cards.value = target?.status === 'done'
      ? cards.value.filter(card => card.key !== key)
      : cards.value.map(card => card.key === key
          ? {
              ...card,
              ...(input.title === undefined ? {} : { title: input.title }),
              ...target
            }
          : card)
    boardCards.value = boardCards.value.map(card => card.key === key
      ? {
          ...card,
          ...(input.title === undefined ? {} : { title: input.title }),
          ...target
        }
      : card)
    // Done is ordered by completion, so a card finished here is the newest one.
    if (target?.status === 'done') {
      const finished = boardCards.value.find(card => card.key === key)
      if (finished) boardCards.value = [finished, ...boardCards.value.filter(card => card !== finished)]
    }
    if (details.value[key]) {
      details.value = { ...details.value, [key]: { ...details.value[key], ...input, status: details.value[key].status, ...target, ...(target && { completedAt: target.status === 'done' ? new Date().toISOString() : null }) } }
    }

    try {
      const updated = await apiFetch<CardResponse>(`/api/v1/cards/${encodeURIComponent(key)}`, {
        method: 'PATCH',
        body: input
      })
      if (mutationVersions.get(key) === mutationVersion) {
        upsertCard(updated)
        if (input.status) syncBlocker(key, updated.status !== 'done')
        if (details.value[key]) {
          details.value = { ...details.value, [key]: { ...details.value[key], ...updated } }
        }
      }
      finishMutation(key, mutationVersion)
      activityVersion.value++
      if (input.assigneeIds) void refreshWatchers(key)
      return updated
    } catch (cause) {
      if (mutationVersions.get(key) === mutationVersion) {
        cards.value = previousCards
        boardCards.value = previousBoard
        details.value = previousDetails
      }
      finishMutation(key, mutationVersion)
      throw cause
    }
  }

  type SectionMove = 'top' | 'up' | 'down' | 'bottom'

  /** Where a card goes for a within-section move, or undefined when it is already there. */
  function sectionMoveTarget(key: string, move: SectionMove): MoveCardInput | undefined {
    const card = cards.value.find(item => item.key === key)
    if (!card) return
    const siblings = cards.value.filter(item => item.backlogSection === card.backlogSection)
    const index = siblings.findIndex(item => item.id === card.id)
    const last = index === siblings.length - 1
    const target = (beforeCardKey: string | null) => ({ backlogSection: card.backlogSection, beforeCardKey })

    if ((move === 'top' || move === 'up') && index > 0) return target(siblings[move === 'top' ? 0 : index - 1]!.key)
    if ((move === 'bottom' || move === 'down') && !last) return target(move === 'bottom' ? null : siblings[index + 2]?.key ?? null)
  }

  async function moveCard(key: string, input: MoveCardInput) {
    cancelRequest()
    const currentCard = cards.value.find(card => card.key === key)
    if (!currentCard) return

    const previousCards = cards.value
    const remainingCards = cards.value.filter(card => card.id !== currentCard.id)
    const insertionIndex = input.beforeCardKey
      ? remainingCards.findIndex(card => card.key === input.beforeCardKey)
      : remainingCards.findLastIndex(card => card.backlogSection === input.backlogSection) + 1
    if (insertionIndex < 0) return

    remainingCards.splice(insertionIndex, 0, {
      ...currentCard,
      backlogSection: input.backlogSection
    })
    cards.value = remainingCards.map((card, index) => ({ ...card, rank: index + 1 }))
    await nextTick()

    const mutationVersion = (mutationVersions.get(key) ?? 0) + 1
    mutationVersions.set(key, mutationVersion)
    let moved: CardResponse
    try {
      moved = await apiFetch<CardResponse>(`/api/v1/cards/${encodeURIComponent(key)}/position`, {
        method: 'PATCH',
        body: input
      })
    } catch (cause) {
      if (mutationVersions.get(key) === mutationVersion) cards.value = previousCards
      finishMutation(key, mutationVersion)
      throw cause
    }

    if (mutationVersions.get(key) === mutationVersion) {
      upsertCard(moved)
      if (input.status) syncBlocker(key, moved.status !== 'done')
      if (details.value[key]) {
        details.value = { ...details.value, [key]: { ...details.value[key], ...moved } }
      }
      void refresh()
    }
    finishMutation(key, mutationVersion)
    activityVersion.value++
    return moved
  }

  async function moveBoardCard(key: string, input: BoardMoveInput) {
    const currentCard = boardCards.value.find(card => card.key === key)
    if (!currentCard) return

    const previousCards = boardCards.value
    const remainingCards = boardCards.value.filter(card => card.id !== currentCard.id)
    // Done is ordered by completion, not rank: a card already there has nowhere else to go, and one moved in
    // is the most recent, so it goes first.
    const target = statusFields(input.status)
    if (currentCard.statusId === input.status && target.status === 'done') return
    const insertionIndex = target.status === 'done'
      ? Math.max(remainingCards.findIndex(card => card.statusId === input.status), 0)
      : input.beforeCardKey
        ? remainingCards.findIndex(card => card.key === input.beforeCardKey)
        : remainingCards.findLastIndex(card => card.statusId === input.status) + 1
    if (insertionIndex < 0) return

    remainingCards.splice(insertionIndex, 0, { ...currentCard, ...target })
    boardCards.value = remainingCards

    const mutationVersion = (mutationVersions.get(key) ?? 0) + 1
    mutationVersions.set(key, mutationVersion)
    try {
      const moved = await apiFetch<CardResponse>(`/api/v1/cards/${encodeURIComponent(key)}/position`, {
        method: 'PATCH',
        body: { backlogSection: pinnedSectionKey.value ?? boardSectionKey.value, ...input }
      })
      if (mutationVersions.get(key) === mutationVersion) {
        upsertCard(moved)
        syncBlocker(key, moved.status !== 'done')
        const detail = details.value[key]
        if (detail) {
          const completedAt = moved.status === detail.status ? detail.completedAt : moved.status === 'done' ? new Date().toISOString() : null
          details.value = { ...details.value, [key]: { ...detail, ...moved, completedAt } }
        }
      }
      activityVersion.value++
      return moved
    } catch (cause) {
      if (mutationVersions.get(key) === mutationVersion) boardCards.value = previousCards
      throw cause
    } finally {
      finishMutation(key, mutationVersion)
    }
  }

  function setParentTasks(parentKey: string, parent: CardDetailResponse, tasks: CardSummaryResponse[]) {
    details.value = { ...details.value, [parentKey]: { ...parent, tasks } }
    cards.value = cards.value.map(card => card.key === parentKey
      ? { ...card, hasSubtasks: tasks.length > 0 }
      : card)
  }

  async function createTask(parentKey: string, title: string, priority: CardPriority = null, dueDate: string | null = null) {
    const task = await postOnce<CardResponse>(`/api/v1/cards/${encodeURIComponent(parentKey)}/tasks`, { title, priority, dueDate }, apiFetch)
    const parent = details.value[parentKey]
    // A live update may have brought it in already.
    if (parent) setParentTasks(parentKey, parent, [...parent.tasks.filter(existing => existing.id !== task.id), task])
    activityVersion.value++
    return task
  }

  async function moveTask(parentKey: string, key: string, beforeTaskKey: string | null) {
    const parent = details.value[parentKey]
    if (!parent) return
    const currentIndex = parent.tasks.findIndex(task => task.key === key)
    if (currentIndex < 0) return
    const previousTasks = parent.tasks
    const nextTasks = parent.tasks.filter(task => task.key !== key)
    const insertionIndex = beforeTaskKey
      ? nextTasks.findIndex(task => task.key === beforeTaskKey)
      : nextTasks.length
    if (insertionIndex < 0) return
    const [task] = previousTasks.slice(currentIndex, currentIndex + 1)
    if (!task) return
    nextTasks.splice(insertionIndex, 0, task)
    details.value = { ...details.value, [parentKey]: { ...parent, tasks: nextTasks } }
    try {
      const moved = await apiFetch<CardResponse>(`/api/v1/cards/${encodeURIComponent(key)}/tasks/position`, {
        method: 'PATCH',
        body: { beforeTaskKey }
      })
      activityVersion.value++
      const currentParent = details.value[parentKey]
      if (!currentParent) return moved
      details.value = {
        ...details.value,
        [parentKey]: {
          ...currentParent,
          tasks: currentParent.tasks.map(item => item.key === key ? { ...item, ...moved } : item)
        }
      }
      return moved
    } catch (cause) {
      const currentParent = details.value[parentKey]
      if (currentParent) {
        details.value = { ...details.value, [parentKey]: { ...currentParent, tasks: previousTasks } }
      }
      throw cause
    }
  }

  async function deleteTask(parentKey: string, key: string) {
    await apiFetch(`/api/v1/cards/${encodeURIComponent(key)}`, { method: 'DELETE' })
    syncBlocker(key, false)
    const parent = details.value[parentKey]
    if (parent) setParentTasks(parentKey, parent, parent.tasks.filter(task => task.key !== key))
    activityVersion.value++
  }

  /** Deletes an issue (with its tasks) or an epic (its issues stay, without the epic) and drops it from every loaded list. */
  async function deleteCard(key: string) {
    await apiFetch(`/api/v1/cards/${encodeURIComponent(key)}`, { method: 'DELETE' })
    syncBlocker(key, false)
    for (const task of details.value[key]?.tasks ?? []) syncBlocker(task.key, false)
    const unlinkEpic = (card: CardSummaryResponse) => card.epic?.key === key ? { ...card, epic: null } : card
    cards.value = cards.value.filter(card => card.key !== key).map(unlinkEpic)
    boardCards.value = boardCards.value.filter(card => card.key !== key).map(unlinkEpic)
    // The card's own detail stays until a reload: the panel or page showing it closes right after, and
    // dropping it here would flash an error state (and unmount the delete dialog) before that happens.
    details.value = Object.fromEntries(Object.entries(details.value).map(([detailKey, detail]) => [detailKey, detailKey === key
      ? detail
      : {
          ...detail,
          epic: detail.epic?.key === key ? null : detail.epic,
          issues: detail.issues.filter(issue => issue.key !== key)
        }]))
    activityVersion.value++
  }

  /** Archives (on) or restores an issue with its tasks, or an epic: it leaves or rejoins the loaded lists, and its detail shows the new state. */
  async function setArchived(key: string, on: boolean) {
    const card = await apiFetch<CardDetailResponse>(`/api/v1/cards/${encodeURIComponent(key)}/${on ? 'archive' : 'restore'}`, { method: 'POST' })
    details.value = { ...details.value, [key]: card }
    for (const item of [card, ...card.tasks]) syncBlocker(item.key, !on && item.status !== 'done')
    // An epic is in no list and its issues stay as they are.
    if (card.type === 'epic') {
      activityVersion.value++
      return card
    }
    if (on) {
      cards.value = cards.value.filter(item => item.id !== card.id)
      boardCards.value = boardCards.value.filter(item => item.id !== card.id)
      details.value = Object.fromEntries(Object.entries(details.value).map(([detailKey, detail]) =>
        [detailKey, { ...detail, issues: detail.issues.filter(issue => issue.id !== card.id) }]))
    } else {
      upsertCard(card)
      syncEpicIssues(card)
    }
    activityVersion.value++
    return card
  }

  async function moveBoundary(nextProjectId: string, input: {
    fromSection: string
    toSection: string
    cardKeys: string[]
  }) {
    reset(nextProjectId)
    cancelRequest()
    const previousCards = cards.value
    const previousDetails = details.value
    const mutationVersionsForCards = new Map<string, number>()
    const movedKeys = new Set(input.cardKeys)
    cards.value = cards.value.map((card) => {
      if (!movedKeys.has(card.key)) return card
      const version = (mutationVersions.get(card.key) ?? 0) + 1
      mutationVersions.set(card.key, version)
      mutationVersionsForCards.set(card.key, version)
      return { ...card, backlogSection: input.toSection }
    })
    details.value = Object.fromEntries(
      Object.entries(details.value).map(([key, detail]) => [
        key,
        movedKeys.has(key) ? { ...detail, backlogSection: input.toSection } : detail
      ])
    )

    try {
      const result = await apiFetch<{ cards: CardSummaryResponse[] }>(
        `/api/v1/projects/${nextProjectId}/backlog/cards`,
        { method: 'PATCH', body: input }
      )
      result.cards.forEach(upsertCard)
      activityVersion.value++
      void refresh()
    } catch (cause) {
      const canRollback = [...mutationVersionsForCards].every(
        ([key, version]) => mutationVersions.get(key) === version
      )
      if (canRollback) {
        cards.value = previousCards
        details.value = previousDetails
      }
      throw cause
    } finally {
      mutationVersionsForCards.forEach((version, key) => finishMutation(key, version))
    }
  }

  /** Sets or clears (null) one custom field of an issue, and the cached card detail follows. */
  async function updateCardCustomField(key: string, field: CustomFieldResponse, value: CustomFieldValue | null) {
    await apiFetch<CardResponse>(`/api/v1/cards/${encodeURIComponent(key)}`, {
      method: 'PATCH',
      body: { customFields: { [field.id]: value } }
    })
    const detail = details.value[key]
    if (detail) {
      const others = (detail.customFields ?? []).filter(item => item.id !== field.id)
      const { id, name, type, currency, rangeOf } = field
      details.value = { ...details.value, [key]: { ...detail, customFields: value === null ? others : [...others, { id, name, type, currency, rangeOf, archived: false, value }] } }
    }
    activityVersion.value++
    if (field.showOnCard && boardCards.value.some(item => item.key === key)) void refreshBoardFields()
  }

  /** Reloads only the board cards' field values (they follow the project's field order), leaving moves in flight alone. */
  async function refreshBoardFields() {
    const current = projectId.value
    if (!current || !boardLoaded.value) return
    const summaries = await apiFetch<CardSummaryResponse[]>(`/api/v1/projects/${current}/board/cards`, {
      query: boardDone.value === 'all' ? { done: 'all' } : undefined
    }).catch(() => undefined)
    if (!summaries || projectId.value !== current) return
    const fresh = new Map(summaries.map(item => [item.id, item.customFields]))
    boardCards.value = boardCards.value.map(item => fresh.has(item.id) ? { ...item, customFields: fresh.get(item.id) } : item)
  }

  // Drags and edits in the lists hold live updates back (see useLiveHold), like saves and loads in flight do.
  const liveHolds = ref(0)
  const canSync = computed(() => !liveHolds.value && !savesInFlight.value && !loading.value && !boardLoading.value)
  /** The project whose loaded data is out of date. */
  const staleProjectId = ref<string>()
  let syncing = false

  /**
   * Something changed on the server in a project, or anywhere (no id): what is loaded of the open project is read
   * again without a loading state, as soon as nothing is being dragged or saved. Other projects load when opened.
   */
  function sync(changedProjectId?: string) {
    for (const id of projectStates.keys()) {
      if (!changedProjectId || id === changedProjectId) projectStates.delete(id)
    }
    if (projectId.value && (!changedProjectId || changedProjectId === projectId.value)) staleProjectId.value = projectId.value
    void runSync()
  }

  async function runSync() {
    const id = staleProjectId.value
    if (!id || syncing || !canSync.value) return
    staleProjectId.value = undefined
    if (id !== projectId.value) {
      projectStates.delete(id)
      return
    }
    syncing = true
    const versions = () => [savesStarted, requestVersion, boardRequestVersion, projectId.value].join()
    const before = versions()
    const detailVersion = detailRequestVersion
    const cardKey = openCardKey.value
    const read = <T>(wanted: unknown, path: string, query?: object) => wanted
      ? requestFetch<T>(`/api/v1/${path}`, { query } as never) as Promise<T>
      : undefined
    try {
      const [sectionList, statuses, backlog, board, detail] = await Promise.all([
        read<SectionListResponse>(sectionsLoaded.value, `projects/${id}/sections`),
        read<{ items: ProjectStatusResponse[] }>(statusesByProject.value[id], `projects/${id}/statuses`),
        read<CardSummaryResponse[]>(loaded.value, `projects/${id}/cards`),
        read<CardSummaryResponse[]>(boardLoaded.value, `projects/${id}/board/cards`, boardDone.value === 'all' ? { done: 'all' } : undefined),
        // A card that was deleted stays on screen until it is closed, with whatever is being typed in it.
        read<CardDetailResponse>(cardKey, `cards/${encodeURIComponent(cardKey ?? '')}`)?.catch(() => undefined)
      ])
      // What was read may be older than a change made here in the meantime: read it again.
      if (!canSync.value || versions() !== before) {
        staleProjectId.value = id
        return
      }
      if (sectionList) applySections(sectionList)
      if (statuses) statusesByProject.value = { ...statusesByProject.value, [id]: statuses.items }
      if (backlog) cards.value = backlog
      if (board) boardCards.value = board
      if (detail && detailVersion === detailRequestVersion) details.value = { ...details.value, [detail.key]: detail }
      liveVersion.value++
    } catch {
      // The page keeps what it shows; the next signal or a reconnect tries again.
    } finally {
      syncing = false
      void runSync()
    }
  }
  watch([canSync, projectId], () => void runSync())

  function cardByKey(key: string) {
    return cards.value.find(card => card.key === key)
  }

  function cardDetailByKey(key: string) {
    return details.value[key]
  }

  function finishMutation(key: string, version: number) {
    if (mutationVersions.get(key) === version) mutationVersions.delete(key)
  }

  return {
    projectId,
    statusesOf,
    loadStatuses,
    sections,
    boardSectionKey,
    mode,
    activeSprint,
    hasPastSprints,
    startSprint,
    completeSprint,
    sprintDone,
    pinnedSectionKey,
    changeMode,
    changeSectionType,
    changeBoardSection,
    sectionName,
    loadSections,
    addSection,
    renameSection,
    deleteSection,
    moveSection,
    cards,
    boardCards,
    details,
    loading,
    loaded,
    boardLoading,
    boardLoaded,
    activityVersion,
    liveVersion,
    liveHolds,
    openCardKey,
    createdCardKey,
    sync,
    updateBlockers,
    error,
    boardError,
    load,
    loadBoard,
    boardDone,
    setBoardDone,
    refresh,
    loadCard,
    createCard,
    updateCard,
    updateCardCustomField,
    assignEpic,
    changeCardType,
    setCardLabel,
    setWatching,
    refreshWatchers,
    moveCard,
    sectionMoveTarget,
    moveBoardCard,
    createTask,
    moveTask,
    deleteTask,
    deleteCard,
    setArchived,
    moveBoundary,
    cardByKey,
    cardDetailByKey,
    upsertCard
  }
})
