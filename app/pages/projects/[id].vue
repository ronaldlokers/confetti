<script setup lang="ts">
import type { DropdownMenuItem } from '@nuxt/ui'

import type { CardBacklogSection } from '#shared/constants/card'
import type { CardResponse, CardSummaryResponse } from '#shared/contracts/card'
import type { ProjectResponse } from '#shared/contracts/project'

const route = useRoute()
const toast = useToast()
const { t } = useI18n()
const projectId = String(route.params.id)
const { data: project, error } = await useFetch<ProjectResponse>(
  `/api/v1/projects/${projectId}`
)

if (error.value) {
  throw createError({
    statusCode: error.value.statusCode === 404 ? 404 : 500,
    statusMessage: error.value.statusCode === 404
      ? 'Project not found'
      : 'Unable to load project'
  })
}

if (!project.value) {
  throw createError({ statusCode: 404, statusMessage: 'Project not found' })
}

const currentProject = project.value
const highlightedCardId = ref<string>()
const movingCardId = ref<string>()
const draggedCardKey = ref<string>()
const dropTarget = ref<{
  section: CardBacklogSection
  beforeCardKey: string | null
}>()
const sectionOrder: CardBacklogSection[] = ['ready', 'refined', 'inbox']
const {
  data: cards,
  error: backlogError,
  status: backlogStatus,
  refresh: refreshBacklog
} = await useLazyFetch<CardSummaryResponse[]>(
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

function sectionCards(section: CardBacklogSection) {
  return cardsBySection.value[section]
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

function finishDragging() {
  draggedCardKey.value = undefined
  dropTarget.value = undefined
}

function dropCard(section: CardBacklogSection, beforeCardKey: string | null) {
  const movedCard = cards.value.find(card => card.key === draggedCardKey.value)
  finishDragging()

  if (movedCard) {
    void moveBacklogCard(movedCard, section, beforeCardKey)
  }
}

function isDropTarget(section: CardBacklogSection, beforeCardKey: string | null) {
  return dropTarget.value?.section === section
    && dropTarget.value.beforeCardKey === beforeCardKey
}

useSeoMeta({ title: currentProject.name })
</script>

<template>
  <UContainer class="py-16">
    <UButton
      to="/"
      icon="i-tabler-arrow-left"
      color="neutral"
      variant="link"
      class="mb-4 px-0"
    >
      {{ $t('projects.list.title') }}
    </UButton>

    <header class="flex items-center gap-4">
      <h1 class="min-w-0 truncate text-3xl font-semibold">
        {{ currentProject.name }}
      </h1>
      <UBadge
        color="neutral"
        variant="soft"
      >
        {{ currentProject.prefix }}
      </UBadge>
    </header>

    <nav
      class="mt-8 flex gap-2"
      :aria-label="$t('projects.detail.navigation')"
    >
      <UButton
        :to="`/projects/${currentProject.id}`"
        icon="i-tabler-list"
        color="neutral"
        variant="soft"
        aria-current="page"
      >
        {{ $t('projects.detail.backlog') }}
      </UButton>
      <UButton
        :to="`/projects/${currentProject.id}/board`"
        icon="i-tabler-layout-kanban"
        color="neutral"
        variant="ghost"
      >
        {{ $t('projects.detail.board') }}
      </UButton>
    </nav>

    <section class="mt-8">
      <div class="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 class="text-xl font-semibold">
            {{ $t('projects.detail.backlog') }}
          </h2>
          <p class="mt-1 text-sm text-muted">
            {{ $t('projects.detail.backlogDescription') }}
          </p>
        </div>

        <CardCreateModal
          :project-id="currentProject.id"
          @created="addCreatedCard"
        >
          <UButton
            icon="i-tabler-plus"
            aria-keyshortcuts="C"
          >
            {{ $t('cards.create.submit') }}
            <UKbd
              value="c"
              size="sm"
              aria-hidden="true"
            />
          </UButton>
        </CardCreateModal>
      </div>

      <UAlert
        v-if="backlogError"
        class="mt-6"
        color="error"
        :description="$t('projects.detail.backlogError')"
        role="alert"
      />

      <div
        v-else
        class="mt-6 space-y-8"
      >
        <section
          v-for="section in sectionOrder"
          :key="section"
          :aria-labelledby="`backlog-${section}`"
        >
          <div class="flex items-center gap-2">
            <h3
              :id="`backlog-${section}`"
              class="font-semibold"
            >
              {{ $t(`cards.detail.backlogSection.${section}`) }}
            </h3>
            <USkeleton
              v-if="backlogLoading"
              class="h-5 w-7 rounded-full"
            />
            <UBadge
              v-else
              color="neutral"
              variant="soft"
              size="sm"
            >
              {{ cardsBySection[section].length }}
            </UBadge>
          </div>

          <ul
            v-if="backlogLoading"
            class="mt-3 space-y-2"
          >
            <li
              v-for="index in 3"
              :key="index"
            >
              <USkeleton class="h-11 w-full rounded-md" />
            </li>
          </ul>

          <ul
            v-else-if="cardsBySection[section].length"
            class="relative mt-3 overflow-hidden rounded-lg border border-default bg-default"
          >
            <template
              v-for="(card, cardIndex) in cardsBySection[section]"
              :key="card.id"
            >
              <li
                class="relative h-2 -my-1"
                aria-hidden="true"
                :data-drop-before="card.key"
                @dragenter.prevent="showDropTarget(section, card.key)"
                @dragover.prevent="showDropTarget(section, card.key)"
                @drop.prevent="dropCard(section, card.key)"
              >
                <span
                  v-if="isDropTarget(section, card.key)"
                  class="absolute inset-x-1 top-1/2 z-10 h-0.5 -translate-y-1/2 rounded bg-primary"
                />
              </li>
              <li
                class="group flex min-h-11 items-center transition-colors hover:bg-elevated focus-within:bg-elevated"
                :class="{ 'border-b border-default': cardIndex < cardsBySection[section].length - 1 }"
                data-card-row
              >
                <UDropdownMenu :items="moveItems(card)">
                  <UButton
                    :aria-label="$t('cards.backlog.move', { key: card.key })"
                    icon="i-tabler-grip-vertical"
                    color="neutral"
                    variant="ghost"
                    size="xs"
                    class="size-6 shrink-0 cursor-grab p-1 transition-opacity active:cursor-grabbing [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:group-focus-within:opacity-100"
                    :disabled="Boolean(movingCardId)"
                    draggable="true"
                    @dragstart="startDragging($event, card)"
                    @dragend="finishDragging"
                  />
                </UDropdownMenu>
                <NuxtLink
                  :to="`/cards/${card.key}`"
                  :aria-label="card.status === 'in_progress'
                    ? `${card.key}: ${card.title}, ${$t('cards.detail.status.in_progress')}`
                    : `${card.key}: ${card.title}`"
                  class="flex min-w-0 flex-1 items-center gap-3 self-stretch py-2 pr-2 pl-1 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-primary"
                  :class="{ 'bg-primary/10': card.id === highlightedCardId }"
                >
                  <span class="flex min-w-0 flex-1 items-baseline gap-3">
                    <span class="shrink-0 font-mono text-xs leading-5 font-medium text-muted">
                      {{ card.key }}
                    </span>
                    <span class="min-w-0 flex-1 truncate text-sm leading-5">
                      {{ card.title }}
                    </span>
                  </span>
                  <UBadge
                    v-if="card.status === 'in_progress'"
                    color="info"
                    variant="soft"
                    size="sm"
                  >
                    {{ $t('cards.detail.status.in_progress') }}
                  </UBadge>
                </NuxtLink>
              </li>
            </template>
            <li
              class="absolute inset-x-0 bottom-0 z-10 h-2"
              :class="draggedCardKey ? 'pointer-events-auto' : 'pointer-events-none'"
              aria-hidden="true"
              :data-drop-section-end="section"
              @dragenter.prevent="showDropTarget(section, null)"
              @dragover.prevent="showDropTarget(section, null)"
              @drop.prevent="dropCard(section, null)"
            >
              <span
                v-if="isDropTarget(section, null)"
                class="absolute inset-x-1 top-1/2 z-10 h-0.5 -translate-y-1/2 rounded bg-primary"
              />
            </li>
          </ul>

          <div
            v-else
            class="mt-3 flex min-h-14 items-center justify-center rounded-lg border border-dashed border-default px-4 py-3 text-sm text-muted"
            :class="{ 'border-primary bg-primary/5': isDropTarget(section, null) }"
            @dragenter.prevent="showDropTarget(section, null)"
            @dragover.prevent="showDropTarget(section, null)"
            @drop.prevent="dropCard(section, null)"
          >
            {{ $t('cards.backlog.emptySection', {
              section: $t(`cards.detail.backlogSection.${section}`)
            }) }}
          </div>
        </section>
      </div>
    </section>
  </UContainer>
</template>
