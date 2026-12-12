<script setup lang="ts">
import type { ProjectResponse } from '#shared/contracts/project'

// ponytail: a stand-in until the real overview (CF-90) replaces it.
const route = useRoute()
const projectId = String(route.params.id)
const { data: project, error } = await useFetch<ProjectResponse>(`/api/v1/projects/${projectId}`)

if (error.value) {
  throw createError({
    statusCode: error.value.statusCode === 404 ? 404 : 500,
    statusMessage: error.value.statusCode === 404 ? 'Project not found' : 'Unable to load project'
  })
}

if (!project.value) throw createError({ statusCode: 404, statusMessage: 'Project not found' })

const currentProject = project.value
const { t } = useI18n()
useSeoMeta({ title: currentProject.name })
const breadcrumb = [
  { label: currentProject.name, to: `/projects/${currentProject.id}/backlog` },
  { label: t('projects.detail.overview') }
]
</script>

<template>
  <AppPage :breadcrumb="breadcrumb">
    <UContainer class="py-8">
      <div class="flex items-center gap-3">
        <ProjectTile
          :prefix="currentProject.prefix"
          current
        />
        <h1 class="text-xl font-semibold text-highlighted">
          {{ currentProject.name }}
        </h1>
      </div>
      <UButton
        :to="`/projects/${currentProject.id}/backlog`"
        class="mt-4"
        trailing-icon="i-tabler-arrow-right"
      >
        {{ $t('projects.detail.openBacklog') }}
      </UButton>
      <ProjectsProjectTimeline
        :project-id="currentProject.id"
        class="mt-8"
      />
    </UContainer>
  </AppPage>
</template>
