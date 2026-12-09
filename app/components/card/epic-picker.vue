<script setup lang="ts">
import type { CardDetailResponse, CardSummaryResponse } from '#shared/contracts/card'
import { useProjectStore } from '~/stores/project'

const props = defineProps<{ card: CardDetailResponse }>()
const store = useProjectStore()
const endpoint = computed(() => `/api/v1/projects/${props.card.project.id}/epics`)
const { data: epics, status, error } = useLazyFetch<CardSummaryResponse[]>(endpoint)
const saving = ref(false)
const failed = ref(false)

async function changeEpic(event: Event) {
  const select = event.target as HTMLSelectElement
  const key = select.value || null
  if (saving.value || key === (props.card.epic?.key ?? null)) return
  saving.value = true
  failed.value = false
  try {
    await store.assignEpic(props.card.key, key)
  } catch {
    select.value = props.card.epic?.key ?? ''
    failed.value = true
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <div>
    <dt class="text-xs text-muted">
      <label :for="`issue-epic-${card.id}`">{{ $t('projects.epics.epic') }}</label>
    </dt>
    <dd class="mt-1 flex flex-wrap items-center gap-2">
      <select
        :id="`issue-epic-${card.id}`"
        :value="card.epic?.key ?? ''"
        :disabled="saving || status === 'pending' || Boolean(error)"
        class="max-w-full rounded-md border border-default bg-default px-2 py-1 text-sm focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-60"
        @change="changeEpic"
      >
        <option value="">
          {{ $t('projects.epics.none') }}
        </option>
        <option
          v-if="card.epic && !epics?.some(epic => epic.key === card.epic?.key)"
          :value="card.epic.key"
        >
          {{ card.epic.key }} {{ card.epic.title }}
        </option>
        <option
          v-for="epic in epics"
          :key="epic.key"
          :value="epic.key"
        >
          {{ epic.key }} {{ epic.title }}
        </option>
      </select>

      <p
        v-if="failed || error"
        class="basis-full text-sm text-error"
        role="alert"
      >
        {{ $t(failed ? 'projects.epics.assignError' : 'projects.epics.loadError') }}
      </p>
    </dd>
  </div>
</template>
