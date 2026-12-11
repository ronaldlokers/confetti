<script setup lang="ts">
import type { DropdownMenuItem } from '@nuxt/ui'

import type { CardDetailResponse, CardSummaryResponse } from '#shared/contracts/card'
import { useProjectStore } from '~/stores/project'

const props = defineProps<{ card: CardDetailResponse, panel?: boolean }>()
const { t } = useI18n()
const store = useProjectStore()
const epicLink = useContextualCardLink()
const endpoint = computed(() => `/api/v1/projects/${props.card.project.id}/epics`)
const { data: epics, status, error } = useLazyFetch<CardSummaryResponse[]>(endpoint)
const saving = ref(false)
const failed = ref(false)

async function setEpic(key: string | null) {
  if (saving.value || key === (props.card.epic?.key ?? null)) return
  saving.value = true
  failed.value = false
  try {
    await store.assignEpic(props.card.key, key)
  } catch {
    failed.value = true
  } finally {
    saving.value = false
  }
}

function changeEpic(event: Event) {
  const select = event.target as HTMLSelectElement
  void setEpic(select.value || null).then(() => {
    if (failed.value) select.value = props.card.epic?.key ?? ''
  })
}

const menuItems = computed<DropdownMenuItem[][]>(() => {
  const current = props.card.epic
  const options = [...(epics.value ?? [])]
  if (current && !options.some(epic => epic.key === current.key)) options.unshift({ key: current.key, title: current.title } as CardSummaryResponse)

  return [
    ...(current ? [[{ label: t('projects.epics.open', { key: current.key }), icon: 'i-tabler-arrow-up-right', to: epicLink(current.key) }]] : []),
    [
      { label: t('projects.epics.none'), type: 'checkbox' as const, checked: !current, onSelect: () => setEpic(null) },
      ...options.map(epic => ({
        label: `${epic.key} ${epic.title}`,
        type: 'checkbox' as const,
        checked: epic.key === current?.key,
        onSelect: () => setEpic(epic.key)
      }))
    ]
  ]
})
</script>

<template>
  <div
    v-if="panel"
    class="contents"
  >
    <dt class="text-dimmed">
      {{ $t('projects.epics.epic') }}
    </dt>
    <dd class="flex flex-wrap items-center gap-2">
      <UDropdownMenu :items="menuItems">
        <button
          type="button"
          :aria-label="$t('projects.epics.change')"
          :disabled="saving || status === 'pending' || Boolean(error)"
          class="inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded text-start text-[13px] text-highlighted focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-60"
          data-epic-trigger
        >
          <template v-if="card.epic">
            <span
              class="size-2 shrink-0 rounded-full"
              :style="{ backgroundColor: epicColor(card.epic.key) }"
              aria-hidden="true"
            />
            <span class="truncate underline">{{ card.epic.title }}</span>
          </template>
          <span
            v-else
            class="text-dimmed"
          >{{ $t('projects.epics.none') }}</span>
          <UIcon
            name="i-tabler-chevron-down"
            class="size-3 shrink-0 text-dimmed"
            aria-hidden="true"
          />
        </button>
      </UDropdownMenu>
      <p
        v-if="failed || error"
        class="basis-full text-sm text-error"
        role="alert"
      >
        {{ $t(failed ? 'projects.epics.assignError' : 'projects.epics.loadError') }}
      </p>
    </dd>
  </div>
  <div v-else>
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
