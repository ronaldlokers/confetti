<script setup lang="ts">
import type { ProjectResponse } from '~~/shared/contracts/project'

const { data: projects, error } = await useFetch<ProjectResponse[]>('/api/v1/projects', {
  default: () => []
})
</script>

<template>
  <AppPage :breadcrumb="[{ label: $t('projects.list.title') }]">
    <template #actions>
      <UButton
        v-if="projects.length"
        to="/projects/new"
        icon="i-tabler-plus"
      >
        {{ $t('projects.create.submit') }}
      </UButton>
    </template>

    <UContainer class="py-8">
      <h1 class="text-3xl font-semibold">
        {{ $t('projects.list.title') }}
      </h1>

      <UAlert
        v-if="error"
        class="mt-8"
        color="error"
        :description="$t('projects.list.error')"
        role="alert"
      />

      <ul
        v-else-if="projects.length"
        class="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3"
      >
        <li
          v-for="project in projects"
          :key="project.id"
        >
          <UCard class="h-full">
            <NuxtLink
              :to="`/projects/${project.id}`"
              class="flex items-center justify-between gap-4"
            >
              <h2 class="min-w-0 truncate font-semibold">
                {{ project.name }}
              </h2>
              <UBadge
                color="neutral"
                variant="soft"
              >
                {{ project.prefix }}
              </UBadge>
            </NuxtLink>
          </UCard>
        </li>
      </ul>

      <UCard
        v-else
        class="mt-8"
      >
        <div class="py-8 text-center">
          <h2 class="text-lg font-semibold">
            {{ $t('projects.list.emptyTitle') }}
          </h2>
          <p class="mt-1 text-sm text-muted">
            {{ $t('projects.list.emptyDescription') }}
          </p>
          <UButton
            to="/projects/new"
            class="mt-4"
          >
            {{ $t('projects.create.submit') }}
          </UButton>
        </div>
      </UCard>
    </UContainer>
  </AppPage>
</template>
