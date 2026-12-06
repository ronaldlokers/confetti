<script setup lang="ts">
import type { CardResponse, CardSummaryResponse } from '#shared/contracts/card'
import type { ProjectResponse } from '#shared/contracts/project'

const route = useRoute()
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
const sectionOrder = ['ready', 'refined', 'inbox'] as const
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
            class="mt-3 overflow-hidden rounded-lg border border-default bg-default"
          >
            <li
              v-for="card in cardsBySection[section]"
              :key="card.id"
              class="border-b border-default last:border-b-0"
            >
              <NuxtLink
                :to="`/cards/${card.key}`"
                :aria-label="card.status === 'in_progress'
                  ? `${card.key}: ${card.title}, ${$t('cards.detail.status.in_progress')}`
                  : `${card.key}: ${card.title}`"
                class="flex min-h-11 items-center gap-3 px-3 py-2 transition-colors hover:bg-elevated focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-primary"
                :class="{ 'bg-primary/10': card.id === highlightedCardId }"
              >
                <span class="shrink-0 font-mono text-xs font-medium text-muted">
                  {{ card.key }}
                </span>
                <span class="min-w-0 flex-1 truncate text-sm">
                  {{ card.title }}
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
          </ul>

          <div
            v-else
            class="mt-3 flex min-h-14 items-center justify-center rounded-lg border border-dashed border-default px-4 py-3 text-sm text-muted"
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
