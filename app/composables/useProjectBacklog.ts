import type { BadgeProps, DropdownMenuItem, TableColumn } from '@nuxt/ui'

import { CARD_BACKLOG_DISPLAY_ORDER, CARD_STATUSES, type CardBacklogSection } from '#shared/constants/card'
import type { CardResponse, CardSummaryResponse, UpdateCardInput } from '#shared/contracts/card'
import { boundaryPreview, previewBoundaryMove } from '~/utils/backlog'

export function useProjectBacklog(projectId: string) {
  const toast = useToast()
  const { t } = useI18n()
  const highlightedCardId = ref<string>()
  const movingCardId = ref<string>()
  const editingTitleCardKey = ref<string>()
  const editingTitle = ref('')
  const updatingCardKey = ref<string>()
  const draggedCardKey = ref<string>()
  const boundaryDrag = ref<{
    fromSection: CardBacklogSection
    toSection: CardBacklogSection
    previewSection: CardBacklogSection
    cardKeys: string[]
    pointerId: number
  }>()
  const dropTarget = ref<{
    section: CardBacklogSection
    beforeCardKey: string | null
  }>()
  let cleanupBoundaryDrag: (() => void) | undefined
  const sectionOrder = CARD_BACKLOG_DISPLAY_ORDER
  const backlogColumns: TableColumn<CardSummaryResponse>[] = [
    {
      id: 'card',
      header: t('cards.backlog.cardLabel'),
      meta: { class: { td: 'px-4 py-0' } }
    },
    {
      id: 'status',
      header: t('cards.detail.statusLabel'),
      meta: { class: { th: 'w-32 text-right', td: 'relative w-32 px-4 py-0 text-right' } }
    },
    {
      id: 'actions',
      header: '',
      meta: { class: { th: 'w-12', td: 'w-12 px-2 py-0 text-right' } }
    }
  ]
  const {
    data: cards,
    error: backlogError,
    status: backlogStatus,
    refresh: refreshBacklog
  } = useLazyFetch<CardSummaryResponse[]>(
    `/api/v1/projects/${projectId}/cards`,
    { default: () => [] }
  )

  const cardsBySection = computed(() => Object.fromEntries(
    sectionOrder.map(section => [
      section,
      cards.value.filter(card => card.backlogSection === section)
    ])
  ) as Record<(typeof sectionOrder)[number], CardSummaryResponse[]>)
  const backlogLoading = computed(() => backlogStatus.value === 'pending' && !cards.value.length)

  async function addCreatedCard(card: CardResponse) {
    cards.value = [...cards.value, card].sort((left, right) => left.rank - right.rank)
    highlightedCardId.value = card.id
    await refreshBacklog()

    setTimeout(() => {
      if (highlightedCardId.value === card.id) {
        highlightedCardId.value = undefined
      }
    }, 2500)
  }

  function startTitleEditing(card: CardSummaryResponse) {
    if (movingCardId.value || updatingCardKey.value) return
    editingTitleCardKey.value = card.key
    editingTitle.value = card.title
  }

  function cancelTitleEditing() {
    editingTitleCardKey.value = undefined
    editingTitle.value = ''
  }

  async function updateCard(card: CardSummaryResponse, input: UpdateCardInput) {
    if (updatingCardKey.value) return

    const previousCards = cards.value
    updatingCardKey.value = card.key
    cards.value = cards.value.map(item => item.id === card.id ? { ...item, ...input } : item)

    try {
      const updated = await $fetch<CardResponse>(`/api/v1/cards/${card.key}`, {
        method: 'PATCH',
        body: input
      })
      cards.value = cards.value.map(item => item.id === updated.id ? updated : item)
      return updated
    } catch {
      cards.value = previousCards
      toast.add({
        title: t('cards.backlog.updateError.title'),
        description: t('cards.backlog.updateError.description'),
        color: 'error'
      })
      throw new Error('Card update failed')
    } finally {
      updatingCardKey.value = undefined
    }
  }

  async function saveTitle(card: CardSummaryResponse) {
    if (editingTitleCardKey.value !== card.key) return

    const title = editingTitle.value.trim()
    if (!title) {
      toast.add({
        title: t('cards.backlog.updateError.title'),
        description: t('cards.create.titleRequired'),
        color: 'error'
      })
      return
    }

    cancelTitleEditing()
    if (title === card.title) return
    await updateCard(card, { title })
  }

  function statusItems(card: CardSummaryResponse): DropdownMenuItem[][] {
    return [CARD_STATUSES.map(status => ({
      label: t(`cards.detail.status.${status}`),
      type: 'checkbox' as const,
      checked: status === card.status,
      color: statusColor(status),
      disabled: status === card.status || Boolean(updatingCardKey.value),
      onSelect: () => updateCard(card, { status })
    }))]
  }

  function sectionCards(section: CardBacklogSection) {
    return cardsBySection.value[section]
  }

  function statusColor(status: CardSummaryResponse['status']): NonNullable<BadgeProps['color']> {
    if (status === 'done') return 'success'
    if (status === 'in_progress') return 'info'
    return 'neutral'
  }

  function isBoundaryPreviewLine(section: CardBacklogSection, cardKey: string) {
    const drag = boundaryDrag.value
    if (!drag || drag.previewSection !== section || !drag.cardKeys.length) return false

    const movingDown = sectionOrder.indexOf(drag.fromSection) > sectionOrder.indexOf(drag.toSection)
    const sectionCardsList = sectionCards(section)
    const lineCard = movingDown
      ? sectionCardsList.find(card => !drag.cardKeys.includes(card.key))
      : sectionCardsList.find(card => drag.cardKeys.includes(card.key))

    return lineCard?.key === cardKey
  }

  function isBoundaryPreviewEnd(section: CardBacklogSection) {
    const drag = boundaryDrag.value
    if (!drag || drag.previewSection !== section || !drag.cardKeys.length) return false

    const movingDown = sectionOrder.indexOf(drag.fromSection) > sectionOrder.indexOf(drag.toSection)
    return movingDown && sectionCards(section).every(card => drag.cardKeys.includes(card.key))
  }

  function backlogRowStyle(
    section: CardBacklogSection,
    row: { original: CardSummaryResponse },
    selectedCardKey?: string
  ): Record<string, string> {
    const isFirstCard = sectionCards(section)[0]?.id === row.original.id
    const isHighlighted = row.original.id === highlightedCardId.value
    const isSelected = row.original.key === selectedCardKey
    const style: Record<string, string> = {}

    if (isHighlighted || isSelected) {
      style.backgroundColor = `color-mix(in srgb, var(--ui-primary) ${isSelected ? 18 : 10}%, transparent)`
    }

    if (isSelected) {
      style.boxShadow = 'inset 0 0 0 1px var(--ui-primary)'
    }

    if (isDropTarget(section, row.original.key)
      || isBoundaryPreviewLine(section, row.original.key)
      || (isFirstCard && isDropTarget(section, null))) {
      style.boxShadow = 'inset 0 2px 0 var(--ui-primary)'
    }

    return style
  }

  async function commitBoundaryMove(
    sourceCards: CardSummaryResponse[],
    fromSection: CardBacklogSection,
    toSection: CardBacklogSection,
    cardKeys: string[]
  ) {
    if (!cardKeys.length) {
      cards.value = sourceCards
      return
    }

    movingCardId.value = 'boundary'
    try {
      await $fetch(`/api/v1/projects/${projectId}/backlog/cards`, {
        method: 'PATCH',
        body: { fromSection, toSection, cardKeys }
      })
      await refreshBacklog()
    } catch {
      cards.value = sourceCards
      toast.add({
        title: t('cards.backlog.moveError.title'),
        description: t('cards.backlog.moveError.description'),
        color: 'error'
      })
    } finally {
      movingCardId.value = undefined
    }
  }

  function startBoundaryDrag(
    event: PointerEvent,
    upperSection: CardBacklogSection,
    lowerSection: CardBacklogSection
  ) {
    if (event.pointerType === 'touch' || movingCardId.value || boundaryDrag.value) return

    const sourceCards = cards.value
    const startY = event.clientY
    boundaryDrag.value = {
      fromSection: upperSection,
      toSection: lowerSection,
      previewSection: lowerSection,
      cardKeys: [],
      pointerId: event.pointerId
    }
    ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
    const move = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== boundaryDrag.value?.pointerId) return
      const movingDown = moveEvent.clientY >= startY
      const preview = boundaryPreview(
        sourceCards,
        upperSection,
        lowerSection,
        movingDown,
        moveEvent.clientY,
        cardKey => document.querySelector<HTMLElement>(`[data-card-key="${cardKey}"]`)
      )
      boundaryDrag.value = { ...boundaryDrag.value, ...preview }
    }

    const cleanup = () => {
      document.removeEventListener('pointermove', move)
      document.removeEventListener('pointerup', end)
      document.removeEventListener('pointercancel', end)
      cleanupBoundaryDrag = undefined
    }

    const end = async (endEvent: PointerEvent) => {
      if (endEvent.pointerId !== boundaryDrag.value?.pointerId) return
      cleanup()
      const finalDrag = boundaryDrag.value
      const cardKeys = finalDrag.cardKeys
      boundaryDrag.value = undefined
      if (endEvent.type === 'pointercancel') {
        cards.value = sourceCards
        return
      }
      await commitBoundaryMove(
        sourceCards,
        finalDrag.fromSection,
        finalDrag.toSection,
        cardKeys
      )
    }

    document.addEventListener('pointermove', move)
    document.addEventListener('pointerup', end)
    document.addEventListener('pointercancel', end)
    cleanupBoundaryDrag = cleanup
  }

  function moveBoundaryWithKeyboard(
    event: KeyboardEvent,
    fromSection: CardBacklogSection,
    toSection: CardBacklogSection
  ) {
    if (movingCardId.value || boundaryDrag.value) return
    const sourceCards = cards.value
    const movingDown = event.key === 'ArrowDown'
    const movingUp = event.key === 'ArrowUp'
    if (!movingDown && !movingUp) return

    const cardKeys = movingDown
      ? sectionCards(toSection).slice(0, 1).map(card => card.key)
      : sectionCards(fromSection).slice(-1).map(card => card.key)
    if (!cardKeys.length) return

    event.preventDefault()
    const sourceSection = movingDown ? toSection : fromSection
    const targetSection = movingDown ? fromSection : toSection
    previewBoundaryMove(sourceCards, sourceSection, targetSection, cardKeys)
    void commitBoundaryMove(sourceCards, sourceSection, targetSection, cardKeys)
  }

  function canMoveUp(card: CardSummaryResponse) {
    return sectionCards(card.backlogSection).findIndex(item => item.id === card.id) > 0
      || sectionOrder.indexOf(card.backlogSection) > 0
  }

  function canMoveDown(card: CardSummaryResponse) {
    const cardsInSection = sectionCards(card.backlogSection)

    return cardsInSection.findIndex(item => item.id === card.id) < cardsInSection.length - 1
      || sectionOrder.indexOf(card.backlogSection) < sectionOrder.length - 1
  }

  async function moveBacklogCard(
    movedCard: CardSummaryResponse,
    backlogSection: CardBacklogSection,
    beforeCardKey: string | null
  ) {
    if (movingCardId.value || beforeCardKey === movedCard.key) return

    const previousCards = cards.value
    const nextCards = cards.value.filter(card => card.id !== movedCard.id)
    let insertionIndex: number

    if (beforeCardKey) {
      insertionIndex = nextCards.findIndex(card => card.key === beforeCardKey)
      if (insertionIndex < 0) return
    } else {
      const lastSectionIndex = nextCards.findLastIndex(
        card => card.backlogSection === backlogSection
      )
      insertionIndex = lastSectionIndex < 0 ? nextCards.length : lastSectionIndex + 1
    }

    nextCards.splice(insertionIndex, 0, { ...movedCard, backlogSection })
    cards.value = nextCards.map((card, index) => ({ ...card, rank: index + 1 }))
    movingCardId.value = movedCard.id

    try {
      await $fetch(`/api/v1/cards/${movedCard.key}/position`, {
        method: 'PATCH',
        body: { backlogSection, beforeCardKey }
      })
    } catch {
      cards.value = previousCards
      toast.add({
        title: t('cards.backlog.moveError.title'),
        description: t('cards.backlog.moveError.description'),
        color: 'error'
      })
      movingCardId.value = undefined
      return
    }

    await refreshBacklog()
    movingCardId.value = undefined
  }

  function moveUp(card: CardSummaryResponse) {
    const cardsInSection = sectionCards(card.backlogSection)
    const cardIndex = cardsInSection.findIndex(item => item.id === card.id)

    if (cardIndex > 0) {
      return moveBacklogCard(card, card.backlogSection, cardsInSection[cardIndex - 1]?.key ?? null)
    }

    const sectionIndex = sectionOrder.indexOf(card.backlogSection)
    const previousSection = sectionOrder[sectionIndex - 1]

    if (previousSection) {
      return moveBacklogCard(card, previousSection, null)
    }
  }

  function moveDown(card: CardSummaryResponse) {
    const cardsInSection = sectionCards(card.backlogSection)
    const cardIndex = cardsInSection.findIndex(item => item.id === card.id)

    if (cardIndex < cardsInSection.length - 1) {
      return moveBacklogCard(
        card,
        card.backlogSection,
        cardsInSection[cardIndex + 2]?.key ?? null
      )
    }

    const sectionIndex = sectionOrder.indexOf(card.backlogSection)
    const nextSection = sectionOrder[sectionIndex + 1]

    if (nextSection) {
      return moveBacklogCard(card, nextSection, sectionCards(nextSection)[0]?.key ?? null)
    }
  }

  function moveItems(card: CardSummaryResponse): DropdownMenuItem[][] {
    return [
      [
        {
          label: t('cards.backlog.moveUp'),
          icon: 'i-tabler-arrow-up',
          disabled: !canMoveUp(card) || Boolean(movingCardId.value),
          onSelect: () => moveUp(card)
        },
        {
          label: t('cards.backlog.moveDown'),
          icon: 'i-tabler-arrow-down',
          disabled: !canMoveDown(card) || Boolean(movingCardId.value),
          onSelect: () => moveDown(card)
        }
      ],
      sectionOrder.map(section => ({
        label: t('cards.backlog.moveTo', {
          section: t(`cards.detail.backlogSection.${section}`)
        }),
        disabled: section === card.backlogSection || Boolean(movingCardId.value),
        onSelect: () => moveBacklogCard(card, section, null)
      }))
    ]
  }

  function startDragging(event: DragEvent, card: CardSummaryResponse) {
    if (movingCardId.value) {
      event.preventDefault()
      return
    }

    draggedCardKey.value = card.key
    event.dataTransfer?.setData('text/plain', card.key)

    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move'

      const row = (event.currentTarget as HTMLElement).closest<HTMLElement>('[data-card-row]')

      if (row) {
        event.dataTransfer.setDragImage(row, 12, row.offsetHeight / 2)
      }
    }
  }

  function showDropTarget(section: CardBacklogSection, beforeCardKey: string | null) {
    if (!draggedCardKey.value || draggedCardKey.value === beforeCardKey) return
    dropTarget.value = { section, beforeCardKey }
  }

  function tableDropTarget(event: DragEvent, section: CardBacklogSection) {
    const row = (event.target as HTMLElement).closest('tr')
    const cardKey = row?.querySelector<HTMLElement>('[data-card-key]')?.dataset.cardKey ?? null
    showDropTarget(section, cardKey)
  }

  function dropTableCard(event: DragEvent, section: CardBacklogSection) {
    const row = (event.target as HTMLElement).closest('tr')
    const cardKey = row?.querySelector<HTMLElement>('[data-card-key]')?.dataset.cardKey ?? null
    dropCard(section, cardKey, event)
  }

  function finishDragging() {
    const finishedCardKey = draggedCardKey.value
    dropTarget.value = undefined
    setTimeout(() => {
      if (draggedCardKey.value === finishedCardKey) {
        draggedCardKey.value = undefined
      }
    }, 0)
  }

  function dropCard(
    section: CardBacklogSection,
    beforeCardKey: string | null,
    event?: DragEvent
  ) {
    const draggedKey = draggedCardKey.value ?? event?.dataTransfer?.getData('text/plain')
    const movedCard = cards.value.find(card => card.key === draggedKey)
    finishDragging()

    if (movedCard) {
      void moveBacklogCard(movedCard, section, beforeCardKey)
    }
  }

  function isDropTarget(section: CardBacklogSection, beforeCardKey: string | null) {
    return dropTarget.value?.section === section
      && dropTarget.value.beforeCardKey === beforeCardKey
  }

  onBeforeUnmount(() => {
    cleanupBoundaryDrag?.()
  })

  return {
    addCreatedCard,
    backlogColumns,
    backlogError,
    backlogLoading,
    backlogRowStyle,
    boundaryDrag,
    cardsBySection,
    dropCard,
    finishDragging,
    highlightedCardId,
    editingTitle,
    editingTitleCardKey,
    isBoundaryPreviewEnd,
    isBoundaryPreviewLine,
    isDropTarget,
    moveBacklogCard,
    moveBoundaryWithKeyboard,
    moveItems,
    movingCardId,
    sectionOrder,
    showDropTarget,
    saveTitle,
    cancelTitleEditing,
    startTitleEditing,
    statusItems,
    statusColor,
    startBoundaryDrag,
    startDragging,
    tableDropTarget,
    dropTableCard,
    updatingCardKey
  }
}
