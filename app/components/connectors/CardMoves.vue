<script setup lang="ts">
import type { PullRequestRules } from '#shared/contracts/pull-request-rules'
import type { ProjectStatusResponse } from '#shared/contracts/status'

// Confetti's own settings, at the place a connector's project page asks for them.
const { t } = useI18n()
const toast = useToast()
const id = useId()
const form = inject(CONNECTOR_FORM_KEY)!
const base = `/api/v1/projects/${String(useRoute().params.id)}`
const { data: statuses } = useFetch<{ items: ProjectStatusResponse[] }>(`${base}/statuses`, { server: false })
const { data: rules } = useFetch<PullRequestRules>(`${base}/pull-request-rules`, { server: false })
const saving = ref(false)

async function save(event: 'opened' | 'merged', select: HTMLSelectElement) {
  saving.value = true
  try {
    rules.value = await $fetch<PullRequestRules>(`${base}/pull-request-rules`, { method: 'PATCH', body: { [event]: select.value || null } })
  } catch {
    // Show what is saved.
    select.value = rules.value?.[event] ?? ''
    toast.add({ title: t('connectors.cardMoves.error'), color: 'error' })
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <h2 class="text-xs font-semibold tracking-wider text-muted uppercase">
    {{ $t('connectors.cardMoves.title') }}
  </h2>
  <div
    class="divide-y divide-default rounded-xl border border-default bg-elevated"
    data-card-moves
  >
    <div
      v-for="event in (['opened', 'merged'] as const)"
      :key="event"
      class="flex min-h-14 flex-wrap items-center gap-3 px-4 py-2.5"
    >
      <span class="flex min-w-0 flex-[1_1_220px] flex-col">
        <label
          :for="`${id}-${event}`"
          class="text-sm font-semibold"
        >{{ $t(`connectors.cardMoves.${event}`) }}</label>
        <span
          :id="`${id}-${event}-hint`"
          class="text-[13px] text-muted"
        >{{ $t(`connectors.cardMoves.${event}Hint`) }}</span>
      </span>
      <!-- No skeleton: it is a live region, and an open dialog would hide the label beside it from screen readers. -->
      <select
        :id="`${id}-${event}`"
        :value="rules?.[event] ?? ''"
        :disabled="form.disabled || saving || !statuses || !rules"
        :aria-describedby="`${id}-${event}-hint`"
        class="h-[38px] w-55 max-w-full rounded-lg border border-default bg-default px-2.5 text-sm text-highlighted disabled:opacity-60"
        @change="save(event, $event.target as HTMLSelectElement)"
      >
        <option value="">
          {{ rules ? $t('connectors.cardMoves.nothing') : '' }}
        </option>
        <option
          v-for="status in statuses?.items"
          :key="status.id"
          :value="status.id"
        >
          {{ status.name }}
        </option>
      </select>
    </div>
  </div>
</template>
