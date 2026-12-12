<script setup lang="ts">
import type { ProjectResponse } from '#shared/contracts/project'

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
</script>

<template>
  <ProjectsProjectDetail
    :project="currentProject"
    initial-tab="backlog"
  />
</template>
