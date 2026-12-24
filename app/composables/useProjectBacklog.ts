import type { DropdownMenuItem, TableColumn } from '@nuxt/ui'
import { storeToRefs } from 'pinia'

import { CARD_STATUSES } from '#shared/constants/card'
import type { CardResponse, CardSummaryResponse, UpdateCardInput } from '#shared/contracts/card'
import { applyCardMove, boundaryPreview, stepCardMove } from '~/utils/backlog'
import { useProjectStore } from '~/stores/project'

export function useProjectBacklog(projectId: string) {
  const projectStore = useProjectStore()
  const { cards } = storeToRefs(projectStore)
  const toast = useToast()
  const { t } = useI18n()
  const highlightedCardId = ref<string>()
  const movingCardId = ref<string>()
  const editingTitleCardKey = ref<string>()
  const editingTitle = ref('')
  const updatingCardKey = ref<string>()
  const draggedCardKey = ref<string>()
  const boundaryDrag = ref<{
    fromSection: string
    toSection: string
    previewSection: string
    cardKeys: string[]
    movingDown: boolean
    pointerId: number
  }>()
  const boundarySourceCards = ref<CardSummaryResponse[]>()
  const dropTarget = ref<{
    section: string
    beforeCardKey: string | null
  }>()
  let cleanupBoundaryDrag: (() => void) | undefined
  // Section keys top to bottom, as stored for the project.
  const sectionOrder = computed(() => projectStore.sections.map(item => item.key))
  const backlogColumns: TableColumn<CardSummaryResponse>[] = [
    {
      id: 'card',
      header: t('cards.backlog.cardLabel'),
      meta: { class: { td: 'w-full py-0 ps-1 pe-2.5 max-md:contents' } }
    },
    {
      id: 'subtasks',
      header: t('cards.detail.tasks.title'),
      meta: { class: { th: 'w-px', td: 'w-px px-0 pe-2.5 py-0 text-center max-md:col-start-4 max-md:row-start-1 max-md:w-auto max-md:p-0' } }
    },
    {
      id: 'epic',
      header: t('projects.epics.epic'),
      // Only when the list is wide enough to keep the title readable, the side panel open or not.
      meta: { class: { th: 'hidden w-px @xl:table-cell', td: 'hidden w-px px-0 pe-2.5 py-0 text-right whitespace-nowrap @xl:table-cell' } }
    },
    {
      id: 'assignees',
      header: t('cards.assignees.title'),
      meta: { class: { th: 'hidden w-px @md:table-cell', td: 'hidden w-px px-0 pe-2.5 py-0 text-right whitespace-nowrap @md:table-cell' } }
    },
    {
      id: 'status',
      header: t('cards.detail.statusLabel'),
      meta: { class: { th: 'w-px', td: 'relative w-px ps-0 pe-2.5 py-0 text-right whitespace-nowrap max-md:col-start-5 max-md:row-start-1 max-md:w-auto max-md:p-0' } }
    }
  ]
  const backlogError = computed(() => projectStore.error)
  const backlogLoading = computed(() => projectStore.loading && !cards.value.length)
  const sectionLabel = (section: string) => projectStore.sectionName(section)

  void projectStore.load(projectId).catch(() => undefined)

  const cardsBySection = computed(() => Object.fromEntries(
    sectionOrder.value.map(section => [
      section,
      cards.value.filter(card => card.backlogSection === section)
    ])
  ) as Record<string, CardSummaryResponse[]>)
  async function addCreatedCard(card: CardResponse) {
    projectStore.upsertCard(card)
    projectStore.createdCardKey = card.key
    highlightedCardId.value = card.id
    await projectStore.refresh()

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

  function cancelTitleEditing(restoreFocus = true) {
    const key = editingTitleCardKey.value
    editingTitleCardKey.value = undefined
    editingTitle.value = ''
    if (key && restoreFocus) void focusKeyboardTarget(`a[data-card-key="${key}"]`)
  }

  async function updateCard(card: CardSummaryResponse, input: UpdateCardInput) {
    if (updatingCardKey.value) return

    updatingCardKey.value = card.key

    try {
      const updated = await projectStore.updateCard(card.key, input)
      return updated
    } catch {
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
      disabled: status === card.status || cannotStart(card, status) || Boolean(updatingCardKey.value),
      onSelect: () => updateCard(card, { status })
    }))]
  }

  function sectionCards(section: string) {
    return cardsBySection.value[section] ?? []
  }

  function boundarySectionCards(section: string) {
    return (boundarySourceCards.value ?? cards.value)
      .filter(card => card.backlogSection === section)
  }

  function isBoundaryPreviewLine(section: string, cardKey: string) {
    const drag = boundaryDrag.value
    // No preview while the drag would move nothing: a "0 cards" marker is just noise.
    if (!drag || !drag.cardKeys.length || drag.previewSection !== section || isBoundaryPreviewEnd(section)) return false

    const sectionCardsList = boundarySectionCards(section)
    const lineCard = drag.movingDown
      ? sectionCardsList.findLast(card => drag.cardKeys.includes(card.key))
      : sectionCardsList.find(card => drag.cardKeys.includes(card.key))

    return lineCard?.key === cardKey
  }

  function isBoundaryPreviewEnd(section: string) {
    const drag = boundaryDrag.value
    if (!drag || !drag.cardKeys.length || drag.previewSection !== section) return false

    const sectionCardsList = boundarySectionCards(section)
    if (!sectionCardsList.length) return false

    return drag.movingDown && sectionCardsList.every(card => drag.cardKeys.includes(card.key))
  }

  function backlogRowStyle(
    section: string,
    row: { original: CardSummaryResponse },
    selectedCardKey?: string
  ): Record<string, string> {
    const isFirstCard = sectionCards(section)[0]?.id === row.original.id
    const isHighlighted = row.original.id === highlightedCardId.value
    const isSelected = row.original.key === selectedCardKey
    const style: Record<string, string> = {}

    const keyboardRow = keyboardMove.value?.kind === 'row' && keyboardMove.value.key === row.original.key
    if (isSelected || keyboardRow) {
      style.backgroundColor = 'var(--cf-tint)'
      style['--ui-text-dimmed'] = 'var(--ui-text-muted)'
    } else if (isHighlighted || boundaryDrag.value?.cardKeys.includes(row.original.key)) {
      style.backgroundColor = 'var(--cf-wash)'
    }

    const isBoundaryLine = isBoundaryPreviewLine(section, row.original.key)
    if (isDropTarget(section, row.original.key)
      || isBoundaryLine
      || (isFirstCard && isDropTarget(section, null))) {
      style.boxShadow = 'inset 0 2px 0 var(--ui-primary)'
      if (isBoundaryLine && boundaryDrag.value?.movingDown && boundaryDrag.value.cardKeys.length) {
        style.boxShadow = 'inset 0 -2px 0 var(--ui-primary)'
      }
    }

    return style
  }

  async function commitBoundaryMove(
    fromSection: string,
    toSection: string,
    cardKeys: string[]
  ) {
    if (!cardKeys.length) {
      return
    }

    movingCardId.value = 'boundary'
    try {
      await projectStore.moveBoundary(projectId, { fromSection, toSection, cardKeys })
    } catch {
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
    upperSection: string,
    lowerSection: string
  ) {
    if (event.pointerType === 'touch' || movingCardId.value || boundaryDrag.value) return

    const sourceCards = cards.value.map(card => ({ ...card }))
    boundarySourceCards.value = sourceCards
    const startY = event.clientY
    boundaryDrag.value = {
      fromSection: upperSection,
      toSection: lowerSection,
      previewSection: lowerSection,
      cardKeys: [],
      movingDown: true,
      pointerId: event.pointerId
    }
    ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
    const move = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== boundaryDrag.value?.pointerId) return
      const movingDown = moveEvent.clientY >= startY
      const preview = boundaryPreview(
        sourceCards,
        sectionOrder.value,
        upperSection,
        lowerSection,
        movingDown,
        moveEvent.clientY,
        cardKey => document.querySelector<HTMLElement>(`[data-card-row="${cardKey}"]`)
      )
      if (boundaryDrag.value.previewSection === preview.previewSection
        && boundaryDrag.value.movingDown === preview.movingDown
        && boundaryDrag.value.cardKeys.length === preview.cardKeys.length
        && boundaryDrag.value.cardKeys.every((key, index) => key === preview.cardKeys[index])) return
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
        boundarySourceCards.value = undefined
        return
      }
      boundarySourceCards.value = undefined
      await commitBoundaryMove(
        finalDrag.movingDown ? finalDrag.toSection : finalDrag.fromSection,
        finalDrag.movingDown ? finalDrag.fromSection : finalDrag.toSection,
        cardKeys
      )
    }

    document.addEventListener('pointermove', move)
    document.addEventListener('pointerup', end)
    document.addEventListener('pointercancel', end)
    cleanupBoundaryDrag = cleanup
  }

  async function moveBacklogCard(
    movedCard: CardSummaryResponse,
    backlogSection: string,
    beforeCardKey: string | null
  ) {
    if (movingCardId.value || beforeCardKey === movedCard.key) return false

    movingCardId.value = movedCard.id

    try {
      await projectStore.moveCard(movedCard.key, { backlogSection, beforeCardKey })
    } catch {
      toast.add({
        title: t('cards.backlog.moveError.title'),
        description: t('cards.backlog.moveError.description'),
        color: 'error'
      })
      movingCardId.value = undefined
      return false
    }

    movingCardId.value = undefined
    return true
  }

  // Keyboard pick-up: Space/Enter lifts a row or boundary, arrows preview locally,
  // Enter/Space drops with one request, Escape or blur restores.
  type KeyboardMove
    = | { kind: 'row', key: string, original: CardSummaryResponse[] }
      | { kind: 'boundary', upper: string, lower: string, offset: number }
  const keyboardMove = ref<KeyboardMove>()
  const keyboardResult = ref<string>()
  let resultTimer: ReturnType<typeof setTimeout> | undefined

  function rowPosition(key: string) {
    const card = cards.value.find(item => item.key === key)
    const siblings = cards.value.filter(item => item.backlogSection === card?.backlogSection)
    return {
      key,
      section: sectionLabel(card?.backlogSection ?? ''),
      position: siblings.findIndex(item => item.key === key) + 1,
      total: siblings.length
    }
  }

  function boundaryNames(move: Extract<KeyboardMove, { kind: 'boundary' }>) {
    const up = move.offset < 0
    return {
      count: Math.abs(move.offset),
      from: sectionLabel(up ? move.upper : move.lower),
      to: sectionLabel(up ? move.lower : move.upper)
    }
  }

  // While a boundary is dragged: how many cards move and into which section.
  const boundaryLabel = computed(() => {
    const drag = boundaryDrag.value
    if (!drag) return ''
    return t('cards.backlog.boundaryMove', { section: sectionLabel(drag.movingDown ? drag.fromSection : drag.toSection) }, drag.cardKeys.length)
  })

  const keyboardHint = computed(() => {
    const move = keyboardMove.value
    if (!move) return keyboardResult.value
    if (move.kind === 'row') return t('cards.backlog.keyboard.movingCard', rowPosition(move.key))
    if (!move.offset) {
      return t('cards.backlog.keyboard.movingBoundaryNone', { from: sectionLabel(move.upper), to: sectionLabel(move.lower) })
    }
    const names = boundaryNames(move)
    return t('cards.backlog.keyboard.movingBoundary', names, names.count)
  })

  // Section reorder: by dragging the header grip, or by Move up / Move down in the section menu.
  const draggedSectionKey = ref<string>()
  const sectionDropBefore = ref<string | null>()
  /** The section a dragged section is over: dropping puts the dragged section right under it. */
  const sectionDropTarget = ref<string>()
  const movingSection = ref(false)
  useLiveHold(() => !!(draggedCardKey.value || boundaryDrag.value || keyboardMove.value || draggedSectionKey.value
    || movingCardId.value || movingSection.value || updatingCardKey.value || editingTitleCardKey.value))

  // The section that feeds the board stays on top: it cannot move and nothing goes above it.
  const isPinnedSection = (key: string) => key === projectStore.pinnedSectionKey
  const canStepSection = (key: string, step: -1 | 1) => {
    const order = sectionOrder.value
    const neighbour = order[order.indexOf(key) + step]
    return !isPinnedSection(key) && Boolean(neighbour) && !isPinnedSection(neighbour!)
  }

  async function moveSection(key: string, beforeKey: string | null, announce = false) {
    if (movingSection.value || isPinnedSection(key) || (beforeKey !== null && isPinnedSection(beforeKey))) return
    movingSection.value = true
    const before = sectionOrder.value.indexOf(key)
    try {
      await projectStore.moveSection(projectId, key, beforeKey)
      const position = sectionOrder.value.indexOf(key)
      if (announce && position !== before) {
        announceResult(t('cards.backlog.sections.moved', { section: sectionLabel(key), position: position + 1, total: sectionOrder.value.length }))
      }
    } catch {
      toast.add({
        title: t('cards.backlog.sections.moveError.title'),
        description: t('cards.backlog.sections.moveError.description'),
        color: 'error'
      })
    } finally {
      movingSection.value = false
    }
  }

  function stepSection(key: string, step: -1 | 1) {
    if (!canStepSection(key, step)) return
    const order = sectionOrder.value
    const index = order.indexOf(key)
    const neighbour = order[index + step]!
    return moveSection(key, step < 0 ? neighbour : order[index + 2] ?? null, true)
  }

  function startSectionDrag(event: DragEvent, key: string) {
    if (movingSection.value || isPinnedSection(key)) return event.preventDefault()
    draggedSectionKey.value = key
    event.dataTransfer?.setData('application/x-confetti-section', key)
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move'
      const header = (event.currentTarget as HTMLElement).closest<HTMLElement>('[data-section-header]')
      if (header) event.dataTransfer.setDragImage(header, 12, header.offsetHeight / 2)
    }
  }

  // Dropping a section on another one puts it right under that section.
  function overSection(event: DragEvent, key: string) {
    const dragged = draggedSectionKey.value
    if (!dragged) return
    event.preventDefault()
    const order = sectionOrder.value
    const before = order[order.indexOf(key) + 1] ?? null
    // Dropping a section on itself, or on the one it already sits under, changes nothing.
    const changes = key !== dragged && before !== dragged && (before === null || !isPinnedSection(before))
    sectionDropTarget.value = changes ? key : undefined
    sectionDropBefore.value = changes ? before : undefined
  }

  function finishSectionDrag() {
    draggedSectionKey.value = undefined
    sectionDropBefore.value = undefined
    sectionDropTarget.value = undefined
  }

  function dropSection(event: DragEvent) {
    const key = draggedSectionKey.value
    const before = sectionDropBefore.value
    finishSectionDrag()
    if (!key || before === undefined) return
    event.preventDefault()
    void moveSection(key, before)
  }

  function announceResult(text: string) {
    clearTimeout(resultTimer)
    keyboardResult.value = text
    resultTimer = setTimeout(() => (keyboardResult.value = undefined), 2500)
  }

  function focusKeyboardTarget(selector: string) {
    return nextTick(() => document.querySelector<HTMLElement>(selector)?.focus())
  }

  const rowHandleSelector = (key: string) => `[data-card-row="${key}"] [data-row-handle]`
  const boundarySelector = (upper: string, lower: string) => `[data-backlog-boundary="${upper}-${lower}"]`

  function keyboardTargetSelector(move: KeyboardMove) {
    return move.kind === 'row' ? rowHandleSelector(move.key) : boundarySelector(move.upper, move.lower)
  }

  function endKeyboardMove() {
    keyboardMove.value = undefined
    boundaryDrag.value = undefined
    boundarySourceCards.value = undefined
  }

  function cancelKeyboardMove(announce = true) {
    const move = keyboardMove.value
    if (!move) return
    if (move.kind === 'row') cards.value = move.original
    endKeyboardMove()
    if (announce) announceResult(t('cards.backlog.keyboard.cancelled'))
    void focusKeyboardTarget(keyboardTargetSelector(move))
  }

  // A moved row is re-rendered (and loses focus), so focus only counts as lost after the DOM settled.
  function cancelKeyboardMoveOnBlur() {
    setTimeout(() => {
      const move = keyboardMove.value
      if (move && !document.activeElement?.matches(keyboardTargetSelector(move))) cancelKeyboardMove(false)
    }, 0)
  }

  function previewBoundaryOffset(move: Extract<KeyboardMove, { kind: 'boundary' }>) {
    const lowerCards = sectionCards(move.lower)
    const upperCards = sectionCards(move.upper)
    const cardKeys = move.offset > 0
      ? lowerCards.slice(0, move.offset)
      : upperCards.slice(upperCards.length + move.offset)
    boundaryDrag.value = {
      fromSection: move.upper,
      toSection: move.lower,
      previewSection: move.offset > 0 ? move.lower : move.upper,
      cardKeys: cardKeys.map(card => card.key),
      movingDown: move.offset >= 0,
      pointerId: -1
    }
  }

  async function dropKeyboardMove() {
    const move = keyboardMove.value
    if (!move) return
    if (move.kind === 'row') {
      const { key, original } = move
      const target = rowPosition(key)
      const card = cards.value.find(item => item.key === key)!
      const siblings = cards.value.filter(item => item.backlogSection === card.backlogSection)
      const before = siblings[siblings.findIndex(item => item.key === key) + 1]?.key ?? null
      const originalCard = original.find(item => item.key === key)!
      const originalSiblings = original.filter(item => item.backlogSection === originalCard.backlogSection)
      const changed = card.backlogSection !== originalCard.backlogSection
        || target.position !== originalSiblings.findIndex(item => item.key === key) + 1
      cards.value = original
      endKeyboardMove()
      if (!changed || await moveBacklogCard(originalCard, card.backlogSection, before)) {
        announceResult(t('cards.backlog.keyboard.movedCard', target))
      }
      await focusKeyboardTarget(rowHandleSelector(key))
      return
    }

    const { cardKeys } = boundaryDrag.value ?? { cardKeys: [] }
    const names = boundaryNames(move)
    const movingDown = move.offset > 0
    endKeyboardMove()
    if (!cardKeys.length) {
      announceResult(t('cards.backlog.keyboard.boundaryUnchanged'))
      return
    }
    await commitBoundaryMove(movingDown ? move.lower : move.upper, movingDown ? move.upper : move.lower, cardKeys)
    announceResult(t('cards.backlog.keyboard.movedBoundary', names, names.count))
  }

  async function stepKeyboardMove(event: KeyboardEvent, move: KeyboardMove) {
    const step = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0
    if (!step) return
    if (move.kind === 'boundary') {
      const offset = move.offset + step
      if (offset > sectionCards(move.lower).length || -offset > sectionCards(move.upper).length) return
      move.offset = offset
      boundarySourceCards.value = cards.value.map(card => ({ ...card }))
      previewBoundaryOffset(move)
      return
    }

    const target = stepCardMove(cards.value, sectionOrder.value, move.key, step)
    if (!target) return
    cards.value = applyCardMove(cards.value, move.key, target)
    await focusKeyboardTarget(rowHandleSelector(move.key))
  }

  function handleKeyboardMove(event: KeyboardEvent, start: () => KeyboardMove | undefined, owns: (move: KeyboardMove) => boolean) {
    const move = keyboardMove.value
    const pick = event.key === ' ' || event.key === 'Enter'
    if (!move) {
      if (!pick || movingCardId.value || boundaryDrag.value) return
      event.preventDefault()
      const started = start()
      if (started) {
        keyboardMove.value = started
        clearTimeout(resultTimer)
        keyboardResult.value = undefined
        if (started.kind === 'boundary') {
          boundarySourceCards.value = cards.value.map(card => ({ ...card }))
          previewBoundaryOffset(keyboardMove.value as Extract<KeyboardMove, { kind: 'boundary' }>)
        }
      }
      return
    }

    if (!owns(move)) return
    if (pick) {
      event.preventDefault()
      void dropKeyboardMove()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      cancelKeyboardMove()
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault()
      void stepKeyboardMove(event, move)
    }
  }

  function handleRowKeydown(event: KeyboardEvent, card: CardSummaryResponse) {
    handleKeyboardMove(
      event,
      () => ({ kind: 'row', key: card.key, original: cards.value }),
      move => move.kind === 'row' && move.key === card.key
    )
  }

  function handleBoundaryKeydown(event: KeyboardEvent, upper: string, lower: string) {
    handleKeyboardMove(
      event,
      () => ({ kind: 'boundary', upper, lower, offset: 0 }),
      move => move.kind === 'boundary' && move.upper === upper && move.lower === lower
    )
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

  function showDropTarget(section: string, beforeCardKey: string | null) {
    if (!draggedCardKey.value || draggedCardKey.value === beforeCardKey) return
    if (dropTarget.value?.section === section
      && dropTarget.value.beforeCardKey === beforeCardKey) return
    dropTarget.value = { section, beforeCardKey }
  }

  function tableDropTarget(event: DragEvent, section: string) {
    const row = (event.target as HTMLElement).closest('tr')
    const cardKey = row?.querySelector<HTMLElement>('[data-card-key]')?.dataset.cardKey ?? null
    showDropTarget(section, cardKey)
  }

  function dropTableCard(event: DragEvent, section: string) {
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
    section: string,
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

  function isDropTarget(section: string, beforeCardKey: string | null) {
    return dropTarget.value?.section === section
      && dropTarget.value.beforeCardKey === beforeCardKey
  }

  onBeforeUnmount(() => {
    cleanupBoundaryDrag?.()
    cancelKeyboardMove(false)
    clearTimeout(resultTimer)
    boundarySourceCards.value = undefined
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
    canStepSection,
    dropSection,
    isPinnedSection,
    draggedSectionKey,
    finishDragging,
    finishSectionDrag,
    movingSection,
    overSection,
    sectionDropBefore,
    sectionDropTarget,
    startSectionDrag,
    stepSection,
    highlightedCardId,
    editingTitle,
    editingTitleCardKey,
    isBoundaryPreviewEnd,
    isBoundaryPreviewLine,
    isDropTarget,
    moveBacklogCard,
    cancelKeyboardMoveOnBlur,
    handleBoundaryKeydown,
    handleRowKeydown,
    keyboardHint,
    keyboardMove,
    movingCardId,
    boundaryLabel,
    sectionLabel,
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
