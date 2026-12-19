<script setup lang="ts">
import type { SectionListResponse } from '#shared/contracts/section'

// Archive section of Settings > General. Hidden once archived (the page banner offers Restore).
const props = defineProps<{ project: { id: string, name: string, prefix: string } }>()
const { pending, setArchived } = useProjectArchive()
const open = ref(false)
const { data: list, refresh } = await useFetch<SectionListResponse>(`/api/v1/projects/${props.project.id}/sections`)
// A running sprint blocks archiving, in the API too.
const running = computed(() => list.value?.items.find(item => item.sprintState === 'active'))

async function archive() {
  if (await setArchived(props.project, true)) open.value = false
  else await refresh()
}
</script>

<template>
  <section
    class="flex flex-col gap-3 rounded-xl border border-default bg-muted p-5"
    data-project-archive
  >
    <h2 class="text-[15px] font-semibold text-highlighted">
      {{ $t('projects.archive.heading') }}
    </h2>
    <p class="text-[13px] text-muted">
      {{ $t('projects.archive.description') }}
    </p>
    <p
      v-if="running"
      class="text-[13px] text-muted"
      data-archive-blocked
    >
      {{ $t('projects.archive.blocked', { sprint: running.name }) }}
    </p>
    <UModal
      v-model:open="open"
      :title="$t('projects.archive.dialog.title', { name: project.name })"
      :dismissible="!pending"
      :ui="{ title: 'pe-8' }"
    >
      <UButton
        icon="i-tabler-archive"
        color="neutral"
        variant="outline"
        class="w-fit enabled:hover:bg-tint enabled:hover:ring-primary"
        :disabled="!!running"
        data-project-archive-open
      >
        {{ $t('projects.archive.button') }}
      </UButton>
      <template #body>
        <div class="flex flex-col gap-4">
          <p class="text-sm text-muted">
            {{ $t('projects.archive.dialog.body') }}
          </p>
          <p class="text-sm text-muted">
            {{ $t('projects.archive.dialog.prefix', { prefix: project.prefix }) }}
          </p>
          <div class="flex justify-end gap-2">
            <UButton
              color="neutral"
              variant="ghost"
              :disabled="pending"
              @click="open = false"
            >
              {{ $t('projects.archive.dialog.cancel') }}
            </UButton>
            <UButton
              icon="i-tabler-archive"
              :loading="pending"
              data-confirm-project-archive
              @click="archive"
            >
              {{ $t('projects.archive.button') }}
            </UButton>
          </div>
        </div>
      </template>
    </UModal>
  </section>
</template>
