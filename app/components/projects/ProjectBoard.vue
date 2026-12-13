<script setup lang="ts">
import { storeToRefs } from 'pinia'

import { CARD_STATUSES, type CardStatus } from '#shared/constants/card'
import { useProjectStore } from '~/stores/project'

const props = defineProps<{ projectId: string }>()
const emit = defineEmits<{ select: [cardKey: string] }>()
const store = useProjectStore()
const { boardCards, boardDone, boardError, boardLoaded, boardLoading, mode, pinnedSectionKey } = storeToRefs(store)
// Sprint mode without an active sprint: nothing feeds the board.
const noSprint = computed(() => boardLoaded.value && mode.value === 'sprints' && !pinnedSectionKey.value)
const { t, locale } = useI18n()
const toast = useToast()
const draggingCardKey = ref<string>()
const dropTarget = ref<{ status: CardStatus, beforeCardKey: string | null }>()

const cardsByStatus = computed(() => Object.fromEntries(
  CARD_STATUSES.map(status => [
    status,
    boardCards.value.filter(card => card.status === status)
  ])
) as Record<CardStatus, typeof boardCards.value>)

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
function dragOverColumn(event: DragEvent, status: CardStatus) {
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
  const beforeCardKey = (status === 'done' ? firstCard : next)?.dataset.boardCard ?? null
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
          <span class="absolute left-4.5 top-7.5 h-1 w-3.5 -rotate-35 rounded-xs bg-confetti-orange" />
          <span class="absolute left-13 top-2 size-1.75 rounded-full bg-confetti-cyan" />
          <span class="absolute left-24 top-5.5 h-1 w-3.5 rotate-28 rounded-xs bg-confetti-500" />
          <span class="absolute left-32 top-0.5 h-1 w-3 rotate-50 rounded-xs bg-confetti-orange" />
          <span class="absolute left-37.5 top-8.5 h-1 w-3 -rotate-20 rounded-xs bg-confetti-cyan" />
          <span class="absolute left-18.5 top-10.5 size-1.5 rounded-full bg-confetti-500" />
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
        <ProjectsProjectSprintProgress class="max-md:order-3 max-md:w-full" />
        <ProjectsProjectSprintComplete
          :project-id="projectId"
          :section-key="store.activeSprint.key"
        />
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
          scope="global"
        >
          <template #section>
            <NuxtLink
              :to="`/projects/${projectId}/backlog`"
              class="text-primary underline-offset-2 hover:underline"
            >
              {{ store.sectionName(pinnedSectionKey ?? store.boardSectionKey) }}
            </NuxtLink>
          </template>
        </i18n-t>
      </template>
    </div>

    <div
      v-if="!boardError && !noSprint"
      class="grid grid-cols-1 items-start gap-4 overflow-x-auto p-1 focus-visible:outline-2 focus-visible:outline-primary md:min-h-0 md:flex-1 md:grid-cols-[repeat(3,minmax(280px,1fr))] md:grid-rows-[minmax(0,1fr)]"
      role="region"
      tabindex="0"
      :aria-label="$t('projects.detail.boardColumns')"
      :class="{ '-mx-1': store.activeSprint }"
      data-board-scroll
    >
      <section
        v-for="status in CARD_STATUSES"
        :key="status"
        class="min-w-0 rounded-xl border border-default bg-elevated p-2.5 md:flex md:max-h-full md:min-h-0 md:flex-col"
        :data-board-column="status"
        :aria-labelledby="`board-${status}`"
        @dragover.prevent="dragOverColumn($event, status)"
        @drop.prevent="dropCard()"
      >
        <header class="flex h-8 items-center gap-2 px-1">
          <CardStatusIcon :status="status" />
          <h2
            :id="`board-${status}`"
            class="text-[13px] font-semibold text-highlighted"
          >
            {{ $t(`cards.detail.status.${status}`) }}
          </h2>
          <USkeleton
            v-if="boardLoading"
            class="h-4 w-5 rounded"
          />
          <span
            v-else
            class="text-xs tabular-nums text-dimmed"
          >
            {{ cardsByStatus[status].length }}
          </span>
          <span
            v-if="status === 'done'"
            class="relative ms-1 h-4 w-7 shrink-0"
            data-done-confetti
            aria-hidden="true"
          >
            <span class="absolute left-0 top-2 h-0.5 w-1.5 -rotate-[35deg] bg-confetti-orange" />
            <span class="absolute left-3 top-1 size-1 rounded-full bg-confetti-cyan" />
            <span class="absolute left-5 top-3 h-0.5 w-1.5 rotate-30 bg-confetti-500" />
          </span>
          <UButton
            v-if="status === 'done' && mode === 'kanban' && !boardLoading"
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
          class="flex flex-col gap-2 pt-2 md:min-h-0 md:overflow-y-auto"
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
            v-for="card in cardsByStatus[status]"
            :key="card.id"
          >
            <div
              v-if="dropTarget?.status === status && dropTarget.beforeCardKey === card.key"
              class="flex h-16 shrink-0 items-center justify-center rounded-[10px] border-[1.5px] border-dashed border-primary text-xs text-dimmed"
              data-board-drop-slot
              aria-hidden="true"
            >
              {{ $t('projects.detail.dropHere', { key: draggingCardKey }) }}
            </div>
            <NuxtLink
              :to="`/cards/${card.key}`"
              :data-board-card="card.key"
              :draggable="true"
              class="relative flex cursor-grab flex-col gap-2 rounded-[10px] border border-transparent bg-accented p-3 transition hover:border-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary active:cursor-grabbing"
              :class="{ 'opacity-50': draggingCardKey === card.key }"
              @click.prevent="openCard(card.key)"
              @dragstart="startDragging($event, card.key)"
              @dragend="stopDragging"
            >
              <CardKey
                :card-key="card.key"
                data-card-key
              />
              <span class="text-sm/5 text-highlighted">
                {{ card.title }}
              </span>
              <CardEpicLabel
                v-if="card.epic"
                :epic="card.epic"
                data-card-epic
              />
            </NuxtLink>
          </template>
          <div
            v-if="dropTarget?.status === status && dropTarget.beforeCardKey === null"
            class="flex h-16 shrink-0 items-center justify-center rounded-[10px] border-[1.5px] border-dashed border-primary text-xs text-dimmed"
            data-board-drop-slot
            aria-hidden="true"
          >
            {{ $t('projects.detail.dropHere', { key: draggingCardKey }) }}
          </div>
          <p
            v-if="!boardLoading && cardsByStatus[status].length === 0 && dropTarget?.status !== status"
            class="px-2 py-4 text-sm text-muted"
          >
            {{ $t('projects.detail.boardEmpty') }}
          </p>
        </div>
      </section>
    </div>
  </section>
</template>
