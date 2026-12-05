<script setup lang="ts">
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

        <CardCreateModal :project-id="currentProject.id">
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
    </section>
  </UContainer>
</template>
