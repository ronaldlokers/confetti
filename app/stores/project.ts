import { defineStore } from 'pinia'

import type { CardBacklogSection } from '#shared/constants/card'
import type {
  CardDetailResponse,
  CardResponse,
  CardSummaryResponse,
  MoveCardInput,
  UpdateCardInput
} from '#shared/contracts/card'

export type ProjectStoreError = {
  message: string
  statusCode?: number
  statusMessage?: string
}

type ProjectState = {
  cards: CardSummaryResponse[]
  details: Record<string, CardDetailResponse>
  loaded: boolean
  error?: ProjectStoreError
}

export const useProjectStore = defineStore('project', () => {
  const apiFetch = useRequestFetch()
  const projectId = ref<string>()
  const cards = ref<CardSummaryResponse[]>([])
  const details = ref<Record<string, CardDetailResponse>>({})
  const loading = ref(false)
  const error = ref<ProjectStoreError>()
  const loaded = ref(false)
  const projectStates = new Map<string, ProjectState>()
  let requestVersion = 0
  let requestController: AbortController | undefined
  let detailRequestVersion = 0
  let detailRequestController: AbortController | undefined
  const mutationVersions = new Map<string, number>()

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

  function saveProjectState() {
    if (!projectId.value) return
    projectStates.set(projectId.value, {
      cards: cards.value,
      details: details.value,
      loaded: loaded.value,
      error: error.value
    })
  }

  function reset(nextProjectId: string) {
    if (projectId.value === nextProjectId) return
    cancelRequest()
    cancelDetailRequest()
    saveProjectState()
    projectId.value = nextProjectId
    const state = projectStates.get(nextProjectId)
    cards.value = state?.cards ?? []
    details.value = state?.details ?? {}
    loading.value = false
    loaded.value = state?.loaded ?? false
    error.value = state?.error
  }

  function upsertCard(card: CardResponse | CardSummaryResponse) {
    const summary: CardSummaryResponse = {
      id: card.id,
      key: card.key,
      title: card.title,
      backlogSection: card.backlogSection,
      status: card.status,
      rank: card.rank,
      createdAt: card.createdAt,
      updatedAt: card.updatedAt
    }
    const index = cards.value.findIndex(item => item.id === card.id)
    if (summary.status === 'done') {
      if (index >= 0) cards.value = cards.value.filter(item => item.id !== card.id)
      return
    }
    if (index < 0) {
      cards.value = [...cards.value, summary]
    } else {
      cards.value = cards.value.map(item => item.id === card.id ? summary : item)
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
      const summaries = await apiFetch<CardSummaryResponse[]>(`/api/v1/projects/${nextProjectId}/cards`, {
        signal: controller.signal
      })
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
      return card
    } finally {
      if (detailRequestController === controller) detailRequestController = undefined
    }
  }

  async function createCard(
    nextProjectId: string,
    title: string,
    backlogSection: CardBacklogSection
  ) {
    cancelRequest()
    reset(nextProjectId)
    const card = await apiFetch<CardResponse>(`/api/v1/projects/${nextProjectId}/cards`, {
      method: 'POST',
      body: { title, backlogSection }
    })
    upsertCard(card)
    return card
  }

  async function updateCard(key: string, input: UpdateCardInput) {
    cancelRequest()
    const mutationVersion = (mutationVersions.get(key) ?? 0) + 1
    mutationVersions.set(key, mutationVersion)
    const previousCards = cards.value
    const previousDetails = details.value
    cards.value = input.status === 'done'
      ? cards.value.filter(card => card.key !== key)
      : cards.value.map(card => card.key === key
          ? {
              ...card,
              ...(input.title === undefined ? {} : { title: input.title }),
              ...(input.status === undefined ? {} : { status: input.status })
            }
          : card)
    if (details.value[key]) {
      details.value = { ...details.value, [key]: { ...details.value[key], ...input } }
    }

    try {
      const updated = await apiFetch<CardResponse>(`/api/v1/cards/${encodeURIComponent(key)}`, {
        method: 'PATCH',
        body: input
      })
      if (mutationVersions.get(key) === mutationVersion) {
        upsertCard(updated)
        if (details.value[key]) {
          details.value = { ...details.value, [key]: { ...details.value[key], ...updated } }
        }
      }
      finishMutation(key, mutationVersion)
      return updated
    } catch (cause) {
      if (mutationVersions.get(key) === mutationVersion) {
        cards.value = previousCards
        details.value = previousDetails
      }
      finishMutation(key, mutationVersion)
      throw cause
    }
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
      if (details.value[key]) {
        details.value = { ...details.value, [key]: { ...details.value[key], ...moved } }
      }
      void refresh()
    }
    finishMutation(key, mutationVersion)
    return moved
  }

  async function moveBoundary(nextProjectId: string, input: {
    fromSection: CardBacklogSection
    toSection: CardBacklogSection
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
    cards,
    details,
    loading,
    error,
    load,
    refresh,
    loadCard,
    createCard,
    updateCard,
    moveCard,
    moveBoundary,
    cardByKey,
    cardDetailByKey,
    upsertCard
  }
})
