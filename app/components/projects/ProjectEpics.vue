<script setup lang="ts">
import type { CardResponse, CardSummaryResponse } from '#shared/contracts/card'

const props = defineProps<{ projectId: string }>()
const epicLink = useContextualCardLink()
const route = useRoute()
const endpoint = computed(() => `/api/v1/projects/${props.projectId}/epics`)
const { data: epics, status, error, refresh } = useLazyFetch<CardSummaryResponse[]>(endpoint)
const title = ref('')
const creating = ref(false)
const createFailed = ref(false)
const trimmedTitle = computed(() => title.value.trim())

watch(() => route.query.card, (_key, previousKey) => {
  if (previousKey) void refresh()
})

async function createEpic() {
  if (!trimmedTitle.value || creating.value) return
  creating.value = true
  createFailed.value = false
  try {
    const epic = await $fetch<CardResponse>(endpoint.value, {
      method: 'POST', body: { title: trimmedTitle.value }
    })
    epics.value = [...(epics.value ?? []), epic]
    title.value = ''
    await refresh()
  } catch {
    createFailed.value = true
  } finally {
    creating.value = false
  }
}
</script>

<template>
  <section
    class="mt-6 space-y-4"
    aria-labelledby="project-epics-heading"
  >
    <h2
      id="project-epics-heading"
      class="text-lg font-semibold"
    >
      {{ $t('projects.epics.title') }}
    </h2>
    <form
      class="flex flex-wrap items-end gap-2"
      @submit.prevent="createEpic"
    >
      <UFormField
        :label="$t('projects.epics.name')"
        class="w-full max-w-sm"
      >
        <UInput
          v-model="title"
          class="w-full"
          :maxlength="200"
          :disabled="creating"
        />
      </UFormField>
      <UButton
        type="submit"
        icon="i-tabler-plus"
        :loading="creating"
        :disabled="!trimmedTitle"
      >
        {{ $t('projects.epics.create') }}
      </UButton>
    </form>
    <UAlert
      v-if="createFailed"
      color="error"
      :description="$t('projects.epics.createError')"
      role="alert"
    />
    <UAlert
      v-if="error"
      color="error"
      :description="$t('projects.epics.loadError')"
      role="alert"
    />
    <ul
      v-if="epics?.length"
      class="divide-y divide-default rounded-lg border border-default"
    >
      <li
        v-for="epic in epics"
        :key="epic.id"
      >
        <NuxtLink
          :to="epicLink(epic.key)"
          class="flex items-center gap-2 rounded-md p-3 hover:bg-elevated focus-visible:outline-2 focus-visible:outline-primary"
        >
          <UIcon
            name="i-tabler-bolt"
            class="size-4 shrink-0 text-muted"
            aria-hidden="true"
          />
          <span class="shrink-0 font-mono text-xs text-muted">{{ epic.key }}</span>
          <span class="text-sm font-medium">{{ epic.title }}</span>
        </NuxtLink>
      </li>
    </ul>
    <USkeleton
      v-else-if="status === 'pending'"
      class="h-12 w-full"
    />
    <p
      v-else-if="!error"
      class="text-sm text-muted"
    >
      {{ $t('projects.epics.empty') }}
    </p>
  </section>
</template>
