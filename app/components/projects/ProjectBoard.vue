<script setup lang="ts">
import { storeToRefs } from 'pinia'

import { CARD_STATUSES, type CardStatus } from '#shared/constants/card'
import { useProjectStore } from '~/stores/project'

const { canEdit } = useProjectAccess()
const props = defineProps<{ projectId: string }>()
const emit = defineEmits<{ select: [cardKey: string] }>()
const store = useProjectStore()
const estimates = useProjectEstimates(() => props.projectId)
const { boardCards, boardDone, boardError, boardLoaded, boardLoading, mode, pinnedSectionKey } = storeToRefs(store)
// Sprint mode without an active sprint: nothing feeds the board.
const noSprint = computed(() => boardLoaded.value && mode.value === 'sprints' && !pinnedSectionKey.value)
const { t, locale } = useI18n()
const toast = useToast()
const draggingCardKey = ref<string>()
const dropTarget = ref<{ status: string, beforeCardKey: string | null }>()

// One column per status of the project, in board order. Until they are loaded the three default categories
// stand in (the board skeleton), so the layout does not jump.
const columns = computed<{ id: string, name: string, category: CardStatus }[]>(() => {
  const statuses = store.statusesOf(props.projectId)
  return statuses.length
    ? statuses
    : CARD_STATUSES.map(category => ({ id: category, name: t(`cards.detail.status.${category}`), category }))
})
const columnOf = (id: string) => columns.value.find(column => column.id === id)
const isDone = (id: string) => columnOf(id)?.category === 'done'
const firstDoneId = computed(() => columns.value.find(column => column.category === 'done')?.id)

// On a phone the columns swipe sideways: open on the work in progress, once, when the real columns are there.
const scroller = useTemplateRef<HTMLElement>('scroller')
let opened = false
watch(() => boardLoaded.value && !boardLoading.value && store.statusesOf(props.projectId).length > 0 && scroller.value, (element) => {
  if (!element || opened) return
  opened = true
  const column = element.querySelector('[data-board-column="in_progress"]')
  if (column && window.matchMedia('(max-width: 767px)').matches) {
    element.scrollLeft += column.getBoundingClientRect().left - element.getBoundingClientRect().left - 4
  }
}, { flush: 'post', immediate: true })

// Keyboard move: Space picks a card up, arrows move it (previewed locally), Space or Enter drops it with
// one request, Escape or leaving the card puts it back. `index` counts among the column's other cards.
type KeyboardMove = { key: string, from: string, fromIndex: number, status: string, index: number }
const keyboardMove = ref<KeyboardMove>()
const keyboardResult = ref<string>()
useLiveHold(() => !!(draggingCardKey.value || keyboardMove.value))
let resultTimer: ReturnType<typeof setTimeout> | undefined

// Labels and epics filter the loaded cards; moves and keyboard positions count among the cards shown.
const cardFilter = useCardFilters(props.projectId, 'board')
const shownCards = computed(() => boardCards.value.filter(cardFilter.matches))
const cardAssignees = computed(() => boardCards.value.flatMap(card => card.assignees ?? []))

const othersIn = (status: string, key: string) => shownCards.value.filter(card => card.statusId === status && card.key !== key)

const cardsByStatus = computed(() => {
  const move = keyboardMove.value
  const cardsInColumns = Object.fromEntries(
    columns.value.map(column => [
      column.id,
      shownCards.value.filter(card => card.statusId === column.id && card.key !== move?.key)
    ])
  ) as Record<string, typeof boardCards.value>
  const held = move && shownCards.value.find(card => card.key === move.key)
  if (move && held) cardsInColumns[move.status]?.splice(move.index, 0, held)
  return cardsInColumns
})

// The held card's original slot, shown while it is somewhere else.
const keyboardOrigin = computed(() => {
  const move = keyboardMove.value
  if (!move || (move.status === move.from && move.index === move.fromIndex)) return undefined
  return { status: move.from, beforeCardKey: othersIn(move.from, move.key)[move.fromIndex]?.key ?? null }
})

function keyboardPosition(move: KeyboardMove) {
  return {
    key: move.key,
    status: columnOf(move.status)?.name ?? '',
    position: move.index + 1,
    total: othersIn(move.status, move.key).length + 1
  }
}

const keyboardHint = computed(() => keyboardMove.value
  ? t('projects.detail.keyboard.movingCard', keyboardPosition(keyboardMove.value))
  : keyboardResult.value)

function announceResult(text: string) {
  clearTimeout(resultTimer)
  keyboardResult.value = text
  resultTimer = setTimeout(() => (keyboardResult.value = undefined), 2500)
}

// A card moved to another column is a new element, so focus follows it once the DOM has settled.
const focusCard = (key: string) => nextTick(() => document.querySelector<HTMLElement>(`[data-board-card="${key}"]`)?.focus())

function cancelKeyboardMove(announce = true) {
  const move = keyboardMove.value
  if (!move) return
  keyboardMove.value = undefined
  if (announce) announceResult(t('cards.backlog.keyboard.cancelled'))
  void focusCard(move.key)
}

function cancelKeyboardMoveOnBlur() {
  setTimeout(() => {
    const move = keyboardMove.value
    if (move && !document.activeElement?.matches(`[data-board-card="${move.key}"]`)) cancelKeyboardMove(false)
  }, 0)
}

function blockedMove(key: string, status: string) {
  const item = store.boardCards.find(item => item.key === key)
  const category = columnOf(status)?.category
  if (!item || !category || !cannotStart(item, category)) return false
  toast.add({ title: t('cards.relationships.restricted'), color: 'warning' })
  return true
}

async function dropKeyboardMove(move: KeyboardMove) {
  const target = keyboardPosition(move)
  const beforeCardKey = othersIn(move.status, move.key)[move.index]?.key ?? null
  keyboardMove.value = undefined
  if (blockedMove(move.key, move.status)) return
  // The store moves the card optimistically before its request goes out, so focus can follow it right away.
  const moving = move.status !== move.from || move.index !== move.fromIndex
    ? store.moveBoardCard(move.key, { status: move.status, beforeCardKey })
    : undefined
  void focusCard(move.key)
  try {
    await moving
  } catch {
    toast.add({ title: t('cards.backlog.moveError.title'), description: t('cards.backlog.moveError.description'), color: 'error' })
    void focusCard(move.key)
    return
  }
  announceResult(t('projects.detail.keyboard.movedCard', target))
}

function stepKeyboardMove(move: KeyboardMove, key: string) {
  const column = columns.value.findIndex(item => item.id === move.status)
  const status = (key === 'ArrowLeft' ? columns.value[column - 1] : key === 'ArrowRight' ? columns.value[column + 1] : columns.value[column])?.id
  if (!status) return
  const total = othersIn(status, move.key).length
  // Done is ordered by completion: a card moved there is the most recent, and one already there stays put.
  let index = isDone(status) ? (move.from === status ? move.fromIndex : 0) : Math.min(move.index, total)
  if (status === move.status && !isDone(status)) index += key === 'ArrowUp' ? -1 : key === 'ArrowDown' ? 1 : 0
  if (index < 0 || index > total || (status === move.status && index === move.index)) return
  keyboardMove.value = { ...move, status, index }
  void focusCard(move.key)
}

function handleCardKeydown(event: KeyboardEvent, cardKey: string, status: string) {
  const move = keyboardMove.value
  if (!move) {
    if (event.key !== ' ' || draggingCardKey.value) return
    event.preventDefault()
    const fromIndex = (cardsByStatus.value[status] ?? []).findIndex(card => card.key === cardKey)
    clearTimeout(resultTimer)
    keyboardResult.value = undefined
    keyboardMove.value = { key: cardKey, from: status, fromIndex, status, index: fromIndex }
    return
  }
  if (move.key !== cardKey) return
  if (event.key === ' ' || event.key === 'Enter') {
    event.preventDefault()
    void dropKeyboardMove(move)
  } else if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    cancelKeyboardMove()
  } else if (event.key.startsWith('Arrow')) {
    event.preventDefault()
    stepKeyboardMove(move, event.key)
  }
}

function openCard(cardKey: string) {
  emit('select', cardKey)
}

function startDragging(event: DragEvent, cardKey: string) {
  draggingCardKey.value = cardKey
  event.dataTransfer?.setData('text/plain', cardKey)
  if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'
}

// The slot goes before the first card whose midpoint is below the pointer. Midpoints are measured as if the
// slot weren't there (cards after it count without its height), so the answer depends only on the pointer:
// the slot never flickers as it pushes cards down, and gaps or padding never fall back to "end of column".
function dragOverColumn(event: DragEvent, status: string) {
  if (!draggingCardKey.value) return
  const column = event.currentTarget as HTMLElement
  const slot = column.querySelector<HTMLElement>('[data-board-drop-slot]')
  const slotSpace = slot ? slot.offsetHeight + parseFloat(getComputedStyle(slot.parentElement!).rowGap || '0') : 0
  const next = [...column.querySelectorAll<HTMLElement>('[data-board-card]')]
    .filter(card => card.dataset.boardCard !== draggingCardKey.value)
    .find((card) => {
      const box = card.getBoundingClientRect()
      const shift = slot && slot.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING ? slotSpace : 0
      return event.clientY < box.top - shift + box.height / 2
    })
  // Done is ordered by completion: a card dropped there is the most recent, so the slot is always on top.
  const firstCard = column.querySelector<HTMLElement>('[data-board-card]:not([data-board-card="' + draggingCardKey.value + '"])')
  const beforeCardKey = (isDone(status) ? firstCard : next)?.dataset.boardCard ?? null
  if (dropTarget.value?.status === status && dropTarget.value.beforeCardKey === beforeCardKey) return
  dropTarget.value = { status, beforeCardKey }
}

function stopDragging() {
  draggingCardKey.value = undefined
  dropTarget.value = undefined
}

// Every drop resolves to the target the dashed slot is showing; only a drop with no target is ignored.
async function dropCard() {
  const key = draggingCardKey.value
  const target = dropTarget.value
  stopDragging()
  if (!key || !target || key === target.beforeCardKey) return
  const { status, beforeCardKey } = target
  if (blockedMove(key, status)) return

  try {
    await store.moveBoardCard(key, { status, beforeCardKey })
  } catch {
    toast.add({
      title: t('cards.backlog.moveError.title'),
      description: t('cards.backlog.moveError.description'),
      color: 'error'
    })
  }
}

void store.loadStatuses(props.projectId).catch(() => undefined)
void store.loadBoard(props.projectId).catch(() => undefined)
</script>

<template>
  <section
    class="md:flex md:min-h-0 md:flex-1 md:flex-col"
    :class="{ 'mt-6': mode === 'kanban' }"
    data-board-list
  >
    <UAlert
      v-if="boardError"
      color="error"
      :description="$t('projects.detail.boardError')"
      role="alert"
    />

    <div
      v-if="!boardError && noSprint"
      class="grid flex-1 place-items-center px-6 pb-30 pt-24"
      data-board-no-sprint
    >
      <div class="flex max-w-110 flex-col items-center gap-3 text-center">
        <span
          class="relative h-14 w-45"
          aria-hidden="true"
        >
          <span class="absolute left-4.5 top-7.5 h-1 w-3.5 -rotate-35 rounded-xs bg-spark" />
          <span class="absolute left-13 top-2 size-1.75 rounded-full bg-dot" />
          <span class="absolute left-24 top-5.5 h-1 w-3.5 rotate-28 rounded-xs bg-ribbon" />
          <span class="absolute left-32 top-0.5 h-1 w-3 rotate-50 rounded-xs bg-spark" />
          <span class="absolute left-37.5 top-8.5 h-1 w-3 -rotate-20 rounded-xs bg-dot" />
          <span class="absolute left-18.5 top-10.5 size-1.5 rounded-full bg-ribbon" />
        </span>
        <h2 class="text-2xl/8 font-semibold text-highlighted">
          {{ $t('projects.detail.noSprintTitle') }}
        </h2>
        <p class="text-muted">
          {{ $t('projects.detail.noSprintDescription') }}
        </p>
        <UButton
          :to="`/projects/${projectId}/backlog`"
          class="mt-6"
          data-board-backlog-link
        >
          {{ $t('projects.detail.goToBacklog') }}
        </UButton>
      </div>
    </div>

    <div
      v-if="!boardError && boardLoaded && !noSprint"
      class="mb-3 flex flex-wrap items-center text-[13px] text-muted"
      :class="store.activeSprint ? 'gap-x-4 gap-y-2' : 'gap-1.5 px-1'"
      data-board-source
    >
      <template v-if="store.activeSprint">
        <NuxtLink
          :to="`/projects/${projectId}/backlog`"
          class="text-[22px]/7 font-semibold wrap-anywhere text-highlighted hover:underline md:max-w-1/3"
        >{{ store.activeSprint.name }}</NuxtLink>
        <span
          v-if="store.activeSprint.startDate && store.activeSprint.endDate"
          class="inline-flex items-center gap-1.5 whitespace-nowrap max-md:order-2"
        >
          <UIcon
            name="i-tabler-calendar"
            class="size-3.5"
          />
          {{ formatDate(store.activeSprint.startDate, locale) }} – {{ formatDate(store.activeSprint.endDate, locale) }}
        </span>
        <ProjectsProjectEstimateTotal
          v-if="estimates"
          :total="estimates[store.activeSprint.key]"
          class="ms-auto md:hidden"
        />
        <ProjectsProjectSprintProgress class="max-md:order-3 max-md:w-full" />
      </template>
      <template v-else>
        <UIcon
          name="i-tabler-layout-columns"
          class="size-3.5"
          aria-hidden="true"
        />
        <i18n-t
          keypath="projects.detail.boardShowing"
          tag="span"
          data-board-showing
          scope="global"
        >
          <template #section>
            <NuxtLink
              :to="`/projects/${projectId}/backlog`"
              class="text-primary underline underline-offset-2 hover:text-highlighted"
            >
              {{ store.sectionName(pinnedSectionKey ?? store.boardSectionKey) }}
            </NuxtLink>
          </template>
        </i18n-t>
      </template>
      <!-- One group, so the two never end up apart when the row wraps. -->
      <div class="ms-auto flex gap-2">
        <ProjectsProjectSprintComplete
          v-if="store.activeSprint && canEdit"
          :project-id="projectId"
          :section-key="store.activeSprint.key"
        />
        <ProjectsProjectCardFilter
          :project-id="projectId"
          :assignees="cardAssignees"
        />
      </div>
    </div>
    <ProjectsProjectFilterSummary
      v-if="cardFilter.active.value && boardLoaded && !boardLoading && !boardError && !noSprint"
      :project-id="projectId"
      :shown="shownCards.length"
      :total="boardCards.length"
      :assignees="cardAssignees"
    />

    <p
      id="board-move-hint"
      class="sr-only"
    >
      {{ $t('projects.detail.keyboard.pickUpHint') }}
    </p>
    <div
      role="status"
      aria-live="assertive"
      aria-atomic="true"
      :class="keyboardHint ? 'mb-3' : 'sr-only'"
    >
      <p
        v-if="keyboardHint"
        class="m-0 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-[10px] border border-primary bg-tint px-3.5 py-2.5 text-[13px]"
        data-keyboard-hint
      >
        <strong class="font-semibold text-highlighted">{{ keyboardHint }}</strong>
        <span
          v-if="keyboardMove"
          class="flex flex-wrap items-center gap-1.5 text-muted"
        >
          <UKbd value="←" />
          <UKbd value="→" />
          <UKbd value="↑" />
          <UKbd value="↓" />
          {{ $t('cards.backlog.keyboard.toMove') }} ·
          <UKbd value="Space" />
          {{ $t('cards.backlog.keyboard.toDrop') }} ·
          <UKbd value="Esc" />
          {{ $t('cards.backlog.keyboard.toCancel') }}
        </span>
      </p>
    </div>

    <div
      v-if="!boardError && !noSprint"
      ref="scroller"
      class="flex snap-x snap-mandatory scroll-px-1 items-start gap-3 overflow-x-auto p-1 md:grid md:snap-none md:gap-4 focus-visible:outline-2 focus-visible:outline-primary md:min-h-0 md:flex-1 md:grid-cols-[repeat(var(--board-columns),minmax(280px,1fr))] md:grid-rows-[minmax(0,1fr)]"
      :style="{ '--board-columns': columns.length }"
      role="region"
      tabindex="0"
      :aria-label="$t('projects.detail.boardColumns')"
      :class="{ '-mx-1': store.activeSprint }"
      data-board-scroll
    >
      <section
        v-for="column in columns"
        :key="column.id"
        class="flex max-h-[70dvh] w-[310px] max-w-[85vw] min-w-0 shrink-0 snap-start flex-col rounded-xl border border-default bg-elevated p-2.5 md:max-h-full md:min-h-0 md:w-auto md:max-w-none md:shrink"
        :data-board-column="column.category"
        :data-board-status="column.id"
        :aria-labelledby="`board-${column.id}`"
        @dragover.prevent="dragOverColumn($event, column.id)"
        @drop.prevent="dropCard()"
      >
        <header class="flex h-8 items-center gap-2 px-1">
          <CardStatusIcon :status="column.category" />
          <h2
            :id="`board-${column.id}`"
            class="text-[13px] font-semibold text-highlighted"
          >
            {{ column.name }}
          </h2>
          <USkeleton
            v-if="boardLoading"
            class="h-4 w-5 rounded"
          />
          <span
            v-else
            class="text-xs tabular-nums text-dimmed"
          >
            {{ cardsByStatus[column.id]?.length ?? 0 }}
          </span>
          <span
            v-if="column.category === 'done'"
            class="relative ms-1 h-4 w-7 shrink-0"
            data-done-confetti
            aria-hidden="true"
          >
            <span class="absolute left-0 top-2 h-0.5 w-1.5 -rotate-[35deg] bg-spark" />
            <span class="absolute left-3 top-1 size-1 rounded-full bg-dot" />
            <span class="absolute left-5 top-3 h-0.5 w-1.5 rotate-30 bg-ribbon" />
          </span>
          <UButton
            v-if="column.id === firstDoneId && mode === 'kanban' && !boardLoading"
            class="ms-auto"
            size="xs"
            color="neutral"
            variant="link"
            data-done-toggle
            :label="boardDone === 'all' ? $t('projects.detail.doneShowRecent') : $t('projects.detail.doneShowAll')"
            @click="store.setBoardDone(boardDone === 'all' ? 'recent' : 'all').catch(() => undefined)"
          />
        </header>

        <div
          class="flex min-h-0 flex-col gap-2 overflow-y-auto pt-2"
          data-board-cards
        >
          <template v-if="boardLoading">
            <USkeleton
              v-for="index in 2"
              :key="index"
              class="h-20 rounded-[10px]"
            />
          </template>
          <template
            v-for="card in cardsByStatus[column.id]"
            :key="card.id"
          >
            <div
              v-if="dropTarget?.status === column.id && dropTarget.beforeCardKey === card.key"
              class="flex h-16 shrink-0 items-center justify-center rounded-[10px] border-[1.5px] border-dashed border-primary text-xs text-dimmed"
              data-board-drop-slot
              aria-hidden="true"
            >
              {{ $t('projects.detail.dropHere', { key: draggingCardKey }) }}
            </div>
            <div
              v-if="keyboardOrigin?.status === column.id && keyboardOrigin.beforeCardKey === card.key"
              class="flex h-16 shrink-0 items-center justify-center rounded-[10px] border-[1.5px] border-dashed border-muted text-xs text-dimmed"
              data-board-origin-slot
              aria-hidden="true"
            >
              {{ $t('projects.detail.wasHere', { key: keyboardMove?.key }) }}
            </div>
            <NuxtLink
              :to="`/cards/${card.key}`"
              :data-board-card="card.key"
              :draggable="canEdit"
              class="relative flex cursor-grab flex-col gap-2 rounded-[10px] border border-muted bg-accented p-3 transition hover:border-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary active:cursor-grabbing"
              :class="{ 'opacity-50': draggingCardKey === card.key, 'border-primary shadow-lg ring-2 ring-primary': keyboardMove?.key === card.key }"
              :aria-describedby="keyboardMove ? undefined : 'board-move-hint'"
              :data-board-held="keyboardMove?.key === card.key || undefined"
              @click.prevent="openCard(card.key)"
              @keydown="canEdit && handleCardKeydown($event, card.key, column.id)"
              @blur="cancelKeyboardMoveOnBlur"
              @dragstart="startDragging($event, card.key)"
              @dragend="stopDragging"
            >
              <span
                class="flex items-center gap-1.5"
                data-card-key
              >
                <CardKey :card-key="card.key" />
                <CardTypeIcon
                  :type="card.type"
                  :card-type="card.cardType"
                  :label="card.cardType?.name"
                  class="size-3.5"
                />
                <CardBlocked
                  :card="card"
                  class="ms-auto"
                />
                <CardPriorityIcon
                  v-if="card.priority"
                  :priority="card.priority"
                  class="ms-auto"
                  named
                />
              </span>
              <span
                class="text-sm/5 text-highlighted"
                data-board-card-title
              >
                {{ card.title }}
              </span>
              <CardLabelChips
                v-if="card.labels?.length"
                :labels="card.labels"
                data-board-card-labels
              />
              <CardBoardFields
                v-if="card.customFields?.length"
                :fields="card.customFields"
                data-board-card-fields
              />
              <span
                v-if="card.epic || card.dueDate || card.estimate || card.assignees?.length"
                class="flex flex-wrap items-center justify-between gap-2"
              >
                <CardEpicLabel
                  v-if="card.epic"
                  :epic="card.epic"
                  data-card-epic
                />
                <span
                  v-if="card.dueDate || card.estimate || card.assignees?.length"
                  class="ms-auto flex items-center gap-2"
                >
                  <CardDueDate
                    v-if="card.dueDate"
                    :date="card.dueDate"
                    :done="card.status === 'done'"
                  />
                  <CardEstimate
                    v-if="card.estimate"
                    :points="card.estimate"
                  />
                  <CardAssigneeStack
                    :assignees="card.assignees"
                  />
                </span>
              </span>
            </NuxtLink>
          </template>
          <div
            v-if="dropTarget?.status === column.id && dropTarget.beforeCardKey === null"
            class="flex h-16 shrink-0 items-center justify-center rounded-[10px] border-[1.5px] border-dashed border-primary text-xs text-dimmed"
            data-board-drop-slot
            aria-hidden="true"
          >
            {{ $t('projects.detail.dropHere', { key: draggingCardKey }) }}
          </div>
          <div
            v-if="keyboardOrigin?.status === column.id && keyboardOrigin.beforeCardKey === null"
            class="flex h-16 shrink-0 items-center justify-center rounded-[10px] border-[1.5px] border-dashed border-muted text-xs text-dimmed"
            data-board-origin-slot
            aria-hidden="true"
          >
            {{ $t('projects.detail.wasHere', { key: keyboardMove?.key }) }}
          </div>
          <p
            v-if="!boardLoading && (cardsByStatus[column.id]?.length ?? 0) === 0 && dropTarget?.status !== column.id && keyboardOrigin?.status !== column.id"
            class="px-2 py-4 text-sm text-muted"
          >
            {{ cardFilter.active.value ? $t('cards.filters.noMatchColumn') : $t('projects.detail.boardEmpty') }}
          </p>
        </div>
      </section>
    </div>
  </section>
</template>
