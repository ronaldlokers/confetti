<script setup lang="ts">
import { storeToRefs } from 'pinia'

import { CARD_STATUSES, type CardStatus } from '#shared/constants/card'
import { useProjectStore } from '~/stores/project'

const props = defineProps<{ projectId: string }>()
const emit = defineEmits<{ select: [cardKey: string] }>()
const store = useProjectStore()
const { boardCards, boardError, boardLoading } = storeToRefs(store)
const { t } = useI18n()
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

function dateLabel(value: string) {
  const date = new Date(value)
  const today = new Date()
  const startOfDate = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()
  const days = Math.round((startOfToday - startOfDate) / 86_400_000)
  if (days <= 0) return t('projects.detail.today')
  if (days === 1) return t('projects.detail.yesterday')
  return t('projects.detail.daysAgo', { count: days })
}

function statusColor(status: CardStatus) {
  if (status === 'done') return 'success'
  if (status === 'in_progress') return 'info'
  return 'neutral'
}

function startDragging(event: DragEvent, cardKey: string) {
  draggingCardKey.value = cardKey
  event.dataTransfer?.setData('text/plain', cardKey)
  if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'
}

function dragOverCard(status: CardStatus, beforeCardKey: string) {
  if (!draggingCardKey.value || draggingCardKey.value === beforeCardKey) return
  dropTarget.value = { status, beforeCardKey }
}

function dragOverColumn(status: CardStatus) {
  if (!draggingCardKey.value) return
  dropTarget.value = { status, beforeCardKey: null }
}

function stopDragging() {
  draggingCardKey.value = undefined
  dropTarget.value = undefined
}

async function dropCard(status: CardStatus, beforeCardKey: string | null) {
  const key = draggingCardKey.value
  stopDragging()
  if (!key || key === beforeCardKey) return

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
    class="mt-6"
    data-board-list
  >
    <UAlert
      v-if="boardError"
      color="error"
      :description="$t('projects.detail.boardError')"
      role="alert"
    />

    <div
      v-else
      class="grid items-start gap-4 lg:grid-cols-3"
    >
      <section
        v-for="status in CARD_STATUSES"
        :key="status"
        class="max-h-[calc(100vh-13rem)] min-w-0 overflow-y-auto rounded-xl border border-default bg-elevated/50 p-3"
        :data-board-column="status"
        :aria-labelledby="`board-${status}`"
        @dragover.prevent="dragOverColumn(status)"
        @drop.prevent="dropCard(status, null)"
      >
        <header class="flex items-center justify-between gap-2 border-b border-inherit px-2 pb-3">
          <h2
            :id="`board-${status}`"
            class="font-semibold"
          >
            {{ $t(`cards.detail.status.${status}`) }}
          </h2>
          <USkeleton
            v-if="boardLoading"
            class="h-5 w-7 rounded-full"
          />
          <UBadge
            v-else
            color="neutral"
            variant="soft"
            size="sm"
          >
            {{ cardsByStatus[status].length }}
          </UBadge>
        </header>

        <div class="space-y-3 pt-3">
          <template v-if="boardLoading">
            <USkeleton
              v-for="index in 2"
              :key="index"
              class="h-16 rounded-lg"
            />
          </template>
          <NuxtLink
            v-for="card in cardsByStatus[status]"
            :key="card.id"
            :to="`/cards/${card.key}`"
            :data-board-card="card.key"
            :draggable="true"
            class="relative block cursor-grab rounded-lg border border-default bg-[#101c24] p-3 text-slate-100 shadow-sm transition hover:border-primary/60 hover:shadow-md focus-visible:outline-2 focus-visible:outline-primary active:cursor-grabbing"
            @click.prevent="openCard(card.key)"
            @dragstart="startDragging($event, card.key)"
            @dragover.prevent.stop="dragOverCard(status, card.key)"
            @drop.prevent.stop="dropCard(status, card.key)"
            @dragend="stopDragging"
          >
            <div
              v-if="dropTarget?.status === status && dropTarget.beforeCardKey === card.key"
              class="pointer-events-none absolute inset-x-0 -top-2 z-10 h-0.5 rounded-full bg-primary"
              aria-hidden="true"
            />
            <div class="absolute start-0 top-0 flex items-center text-xs font-semibold uppercase tracking-wide">
              <UBadge
                :color="statusColor(card.status)"
                class="rounded-none rounded-tl-lg rounded-br-lg"
              >
                {{ card.key }}
              </UBadge>
            </div>
            <div class="pt-5 text-base font-semibold leading-snug text-slate-100">
              {{ card.title }}
            </div>
            <UBadge
              v-if="card.epic"
              icon="i-tabler-bolt"
              color="neutral"
              variant="soft"
              size="sm"
              :label="`${card.epic.key} ${card.epic.title}`"
              :ui="{ label: 'wrap-anywhere whitespace-normal' }"
              class="mt-1 max-w-full items-start"
            />
            <div class="mt-3 flex items-center gap-2 text-[0.68rem] font-medium uppercase tracking-wide text-slate-300">
              <span class="flex items-center gap-1">
                <UIcon
                  name="i-tabler-calendar-plus"
                  class="size-3.5"
                />
                {{ t('projects.detail.added', { date: dateLabel(card.createdAt) }) }}
              </span>
              <span class="h-4 w-px bg-slate-600" />
              <span class="flex items-center gap-1">
                <UIcon
                  name="i-tabler-refresh"
                  class="size-3.5"
                />
                {{ dateLabel(card.updatedAt) }}
              </span>
            </div>
          </NuxtLink>
          <div
            v-if="dropTarget?.status === status && dropTarget.beforeCardKey === null"
            class="pointer-events-none h-0.5 rounded-full bg-primary"
            aria-hidden="true"
          />
          <p
            v-if="!boardLoading && cardsByStatus[status].length === 0"
            class="px-2 py-4 text-sm text-muted"
          >
            {{ $t('projects.detail.boardEmpty') }}
          </p>
        </div>
      </section>
    </div>
  </section>
</template>
