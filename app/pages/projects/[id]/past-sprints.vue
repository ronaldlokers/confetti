<script setup lang="ts">
import type { PastSprintsResponse } from '#shared/contracts/past-sprints'

const projectId = String(useRoute().params.id)
const { locale, t } = useI18n()
const zone = useTimeZone()
const { data, error } = await useFetch<PastSprintsResponse>(`/api/v1/projects/${projectId}/past-sprints`)
if (!data.value) {
  throw createError({ statusCode: error.value?.statusCode ?? 500, statusMessage: 'Unable to load past sprints' })
}

const { project, items } = data.value
if (project.mode === 'kanban' && !items.length) throw createError({ statusCode: 404, statusMessage: 'No sprint history' })

const backlog = `/projects/${projectId}/backlog`
const breadcrumb = computed(() => [
  { label: project.name, to: `/projects/${projectId}` },
  { label: t('projects.detail.backlog'), to: backlog },
  { label: t('sprint.history') }
])
useSeoMeta({ title: () => `${t('sprint.history')} · ${project.name}` })
</script>

<template>
  <AppPage
    :breadcrumb="breadcrumb"
    :prefix="project.prefix"
  >
    <UContainer class="max-w-none space-y-4 py-6 lg:px-6">
      <header class="mb-5">
        <h1 class="text-[22px] font-semibold text-highlighted">
          {{ $t('sprint.history') }}
        </h1>
        <p class="mt-1 text-[13px] text-muted">
          {{ $t('sprint.historyIntro') }}
        </p>
      </header>
      <div
        v-if="!items.length"
        class="flex flex-col items-center gap-3 py-20 text-center"
        data-history-empty
      >
        <UIcon
          name="i-tabler-history"
          class="size-8 text-primary"
        />
        <h2 class="text-lg font-semibold">
          {{ $t('sprint.historyEmpty') }}
        </h2>
        <p class="text-sm text-muted">
          {{ $t('sprint.historyEmptyHint') }}
        </p>
        <UButton :to="backlog">
          {{ $t('sprint.backToBacklog') }}
        </UButton>
      </div>
      <UCollapsible
        v-for="(sprint, index) in items"
        :key="sprint.key"
        :default-open="index === 0"
        class="rounded-xl border border-default bg-elevated"
        :data-past-sprint="sprint.key"
      >
        <button
          type="button"
          class="group flex min-h-[52px] w-full cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 rounded-xl px-3 py-2 text-start hover:bg-accented focus-visible:outline-2 focus-visible:outline-primary"
        >
          <UIcon
            name="i-tabler-chevron-right"
            class="size-3.5 text-dimmed transition-transform group-aria-expanded:rotate-90"
          />
          <span class="text-sm font-semibold wrap-anywhere text-highlighted">{{ sprint.name }}</span>
          <span
            v-if="sprint.startDate || sprint.completedAt"
            class="inline-flex items-center gap-1.5 text-xs text-muted max-md:order-last max-md:ms-6 max-md:w-full"
          >
            <UIcon
              name="i-tabler-calendar"
              class="size-3.5"
            />
            <time
              v-if="sprint.startDate"
              :datetime="sprint.startDate"
            >{{ formatDate(sprint.startDate, locale) }}</time>
            <span v-if="sprint.startDate && sprint.completedAt">–</span>
            <time
              v-if="sprint.completedAt"
              :datetime="sprint.completedAt"
            >{{ formatDate(sprint.completedAt, locale, zone) }}</time>
          </span>
          <span class="ms-auto text-xs text-dimmed">{{ $t('sprint.historyCount', sprint.cards.length) }}</span>
        </button>
        <template #content>
          <p
            v-if="!sprint.cards.length"
            class="border-t border-default p-4 text-sm text-muted"
          >
            {{ $t('sprint.noDoneCards') }}
          </p>
          <NuxtLink
            v-for="card in sprint.cards"
            :key="card.key"
            :to="`/cards/${card.key}`"
            class="flex min-h-[45px] flex-wrap items-center gap-x-3 gap-y-1 border-t border-default px-3.5 py-2 hover:bg-accented focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary md:flex-nowrap"
          >
            <CardStatusIcon status="done" />
            <CardKey :card-key="card.key" />
            <span class="min-w-0 text-sm wrap-anywhere text-highlighted max-md:order-last max-md:w-full md:flex-1">{{ card.title }}</span>
            <CardEpicLabel
              v-if="card.epic"
              :epic="card.epic"
              class="hidden h-6 max-w-56 rounded-md bg-accented px-2 md:flex"
            />
            <time
              v-if="card.doneAt"
              :datetime="card.doneAt"
              class="text-xs whitespace-nowrap text-dimmed max-md:ms-auto"
            >{{ formatDate(card.doneAt, locale, zone) }}</time>
          </NuxtLink>
        </template>
      </UCollapsible>
    </UContainer>
  </AppPage>
</template>
