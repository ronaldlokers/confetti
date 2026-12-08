<script setup lang="ts">
import type { ProjectResponse } from '#shared/contracts/project'

const route = useRoute()
const projectId = String(route.params.id)
const { t } = useI18n()
const tabs = computed(() => [
  {
    label: t('projects.detail.backlog'),
    value: 'backlog',
    icon: 'i-tabler-list'
  },
  {
    label: t('projects.detail.board'),
    value: 'board',
    icon: 'i-tabler-layout-kanban'
  }
])
const activeTab = computed(() => route.path.endsWith('/board') ? 'board' : 'backlog')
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

function selectTab(value: string | number) {
  return navigateTo(value === 'board' ? `/projects/${projectId}/board` : `/projects/${projectId}`)
}

const currentProject = project.value
useSeoMeta({ title: currentProject.name })
</script>

<template>
  <UContainer class="pt-8 pb-16">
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
    </header>

    <nav
      class="mt-6 border-b border-default"
      :aria-label="$t('projects.detail.navigation')"
    >
      <UTabs
        :items="tabs"
        :model-value="activeTab"
        variant="link"
        :content="false"
        @update:model-value="selectTab"
      />
    </nav>

    <ProjectsProjectBacklog :project-id="currentProject.id" />
  </UContainer>
</template>
