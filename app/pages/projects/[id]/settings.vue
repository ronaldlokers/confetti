<script setup lang="ts">
import type { ProjectResponse } from '#shared/contracts/project'

const route = useRoute()
const { t } = useI18n()
const projectId = String(route.params.id)
// Non-owners get a 404 from this endpoint, the same as for the other project pages.
const { data: project, error } = await useFetch<ProjectResponse>(`/api/v1/projects/${projectId}`)

if (error.value) {
  throw createError({
    statusCode: error.value.statusCode === 404 ? 404 : 500,
    statusMessage: error.value.statusCode === 404 ? 'Project not found' : 'Unable to load project'
  })
}

if (!project.value) throw createError({ statusCode: 404, statusMessage: 'Project not found' })

const currentProject = project.value

// One entry per tab; later tabs (Labels) are added here. The tab lives in `?tab=`.
const tabs = computed(() => [
  { value: 'general', label: t('projects.settings.general') },
  { value: 'board', label: t('projects.settings.board') }
])
const tab = computed(() => tabs.value.find(entry => entry.value === route.query.tab)?.value ?? tabs.value[0]!.value)
const breadcrumb = computed(() => [
  { label: currentProject.name, to: `/projects/${currentProject.id}` },
  { label: t('projects.detail.settings'), to: `/projects/${currentProject.id}/settings` },
  { label: tabs.value.find(entry => entry.value === tab.value)!.label }
])

useSeoMeta({ title: () => `${t('projects.detail.settings')} · ${currentProject.name}` })
</script>

<template>
  <AppPage
    :breadcrumb="breadcrumb"
    :prefix="currentProject.prefix"
  >
    <div class="mx-auto flex w-full max-w-[1040px] flex-wrap items-start gap-8 px-6 pb-14 pt-7">
      <nav
        :aria-label="$t('projects.settings.tabs')"
        class="flex max-w-50 flex-[1_1_180px] flex-col gap-0.5"
      >
        <NuxtLink
          v-for="entry in tabs"
          :key="entry.value"
          :to="{ query: { tab: entry.value } }"
          :aria-current="tab === entry.value ? 'page' : undefined"
          class="flex h-9 items-center rounded-lg px-3 text-[13px] font-medium text-muted aria-[current=page]:bg-accented aria-[current=page]:text-highlighted"
        >
          {{ entry.label }}
        </NuxtLink>
      </nav>
      <div class="flex min-w-0 flex-[999_1_480px] flex-col gap-6">
        <template v-if="tab === 'general'">
          <div class="flex flex-col gap-1">
            <h1 class="text-[22px] font-semibold">
              {{ $t('projects.settings.general') }}
            </h1>
            <p class="text-[13px] text-muted">
              {{ $t('projects.settings.generalDescription') }}
            </p>
          </div>
          <div class="flex flex-col gap-5 rounded-xl border border-default bg-muted p-5">
            <label class="flex max-w-80 flex-col gap-1.5 text-[13px] font-medium">
              {{ $t('projects.settings.name') }}
              <input
                :value="currentProject.name"
                readonly
                class="h-[38px] rounded-lg border border-default bg-default px-2.5 text-sm font-normal text-highlighted"
                data-settings-name
              >
            </label>
            <div class="flex flex-col gap-1.5">
              <label
                for="settings-prefix"
                class="text-[13px] font-medium"
              >{{ $t('projects.settings.prefix') }}</label>
              <input
                id="settings-prefix"
                :value="currentProject.prefix"
                readonly
                aria-describedby="settings-prefix-reason"
                class="h-[38px] max-w-80 rounded-lg border border-dashed border-default bg-transparent px-2.5 text-sm font-normal text-dimmed"
                data-settings-prefix
              >
              <span
                id="settings-prefix-reason"
                class="text-xs font-normal text-dimmed"
              >{{ $t('projects.settings.prefixReason') }}</span>
            </div>
          </div>
        </template>
        <template v-else-if="tab === 'board'">
          <div class="flex flex-col gap-1">
            <h1 class="text-[22px] font-semibold">
              {{ $t('projects.settings.board') }}
            </h1>
            <p class="text-[13px] text-muted">
              {{ $t('projects.settings.boardDescription') }}
            </p>
          </div>
          <ProjectsProjectBoardSettings :project-id="currentProject.id" />
        </template>
      </div>
    </div>
  </AppPage>
</template>
