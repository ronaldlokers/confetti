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
const { data: rules, refresh } = useFetch<PullRequestRules>(`${base}/pull-request-rules`, { server: false })

// Shown at once and saved one after the other, so quick ticks do not undo each other.
let queue = Promise.resolve()
let pending = 0
function save(patch: Partial<PullRequestRules>) {
  rules.value = { ...rules.value!, ...patch }
  pending++
  queue = queue.then(async () => {
    try {
      const saved = await $fetch<PullRequestRules>(`${base}/pull-request-rules`, { method: 'PATCH', body: patch })
      if (pending === 1) rules.value = saved
    } catch {
      // Show what is saved.
      await refresh()
      toast.add({ title: t('connectors.cardMoves.error'), color: 'error' })
    } finally {
      pending--
    }
  })
}

function toggle(event: 'opened' | 'merged', statusId: string, checked: boolean) {
  const from = rules.value![`${event}From`].filter(id => id !== statusId)
  save({ [`${event}From`]: checked ? [...from, statusId] : from })
}

// What is being typed: without it, an earlier save that finishes puts the saved names back in the field.
const branchDraft = ref<string | null>(null)

function saveBranches(text: string) {
  save({ mergedBranches: text.split(',').map(name => name.trim()).filter(Boolean) })
  branchDraft.value = null
}

function fromLabel(event: 'opened' | 'merged') {
  const names = statuses.value?.items.filter(status => rules.value?.[`${event}From`].includes(status.id)).map(status => status.name)
  return names?.length ? names.join(', ') : t('connectors.cardMoves.anyStatus')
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
      <div class="flex flex-wrap items-center justify-end gap-2 text-[13px] text-muted max-sm:justify-start">
        <template v-if="rules?.[event] && statuses">
          <span>{{ $t('connectors.cardMoves.from') }}</span>
          <UPopover :content="{ align: 'start' }">
            <UButton
              color="neutral"
              variant="outline"
              trailing-icon="i-tabler-chevron-down"
              class="w-43 justify-between font-normal"
              :disabled="form.disabled"
              :aria-label="$t('connectors.cardMoves.fromLabel', { rule: $t(`connectors.cardMoves.${event}`), statuses: fromLabel(event) })"
            >
              <span class="truncate">{{ fromLabel(event) }}</span>
            </UButton>
            <template #content>
              <fieldset class="flex w-52 flex-col gap-0.5 p-1.5">
                <legend class="sr-only">
                  {{ $t('connectors.cardMoves.fromLegend') }}
                </legend>
                <!-- Done cards stay done when a pull request opens, so there is nothing to tick there. -->
                <label
                  v-for="status in statuses.items"
                  :key="status.id"
                  class="flex min-h-8.5 items-center gap-2.5 rounded-lg px-2 text-[13px] has-checked:bg-primary/10 has-disabled:text-dimmed"
                >
                  <input
                    type="checkbox"
                    class="size-4 accent-(--ui-primary)"
                    :checked="rules[`${event}From`].includes(status.id)"
                    :disabled="event === 'opened' && status.category === 'done' && !rules[`${event}From`].includes(status.id)"
                    @change="toggle(event, status.id, ($event.target as HTMLInputElement).checked)"
                  >
                  {{ status.name }}
                </label>
                <p class="mt-1 border-t border-default px-2 pt-1.5 text-xs text-muted">
                  {{ $t(`connectors.cardMoves.${event}FromHint`) }}
                </p>
              </fieldset>
            </template>
          </UPopover>
          <span>{{ $t('connectors.cardMoves.to') }}</span>
        </template>
        <!-- No skeleton: it is a live region, and an open dialog would hide the label beside it from screen readers. -->
        <select
          :id="`${id}-${event}`"
          :value="rules?.[event] ?? ''"
          :disabled="form.disabled || !statuses || !rules"
          :aria-describedby="`${id}-${event}-hint`"
          class="h-[38px] w-43 max-w-full rounded-lg border border-default bg-default px-2.5 text-sm text-highlighted disabled:opacity-60"
          @change="save({ [event]: ($event.target as HTMLSelectElement).value || null })"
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
      <div
        v-if="event === 'merged' && rules?.merged"
        class="flex w-full flex-wrap items-center gap-3"
      >
        <span class="flex min-w-0 flex-[1_1_180px] flex-col">
          <label
            :for="`${id}-into`"
            class="text-sm font-medium"
          >{{ $t('connectors.cardMoves.into') }}</label>
          <span
            :id="`${id}-into-hint`"
            class="text-[13px] text-muted"
          >{{ $t('connectors.cardMoves.intoHint') }}</span>
        </span>
        <div class="flex flex-[0_1_22rem] flex-wrap items-center justify-end gap-2 max-sm:justify-start">
          <select
            :id="`${id}-into`"
            :value="rules.mergedInto"
            :disabled="form.disabled"
            :aria-describedby="`${id}-into-hint`"
            class="h-[38px] w-43 max-w-full rounded-lg border border-default bg-default px-2.5 text-sm text-highlighted disabled:opacity-60"
            @change="save({ mergedInto: ($event.target as HTMLSelectElement).value as PullRequestRules['mergedInto'] })"
          >
            <option
              v-for="into in (['default', 'any', 'named'] as const)"
              :key="into"
              :value="into"
            >
              {{ $t(`connectors.cardMoves.intoOptions.${into}`) }}
            </option>
          </select>
          <template v-if="rules.mergedInto === 'named'">
            <input
              type="text"
              :value="branchDraft ?? rules.mergedBranches.join(', ')"
              :disabled="form.disabled"
              :aria-label="$t('connectors.cardMoves.branches')"
              :aria-describedby="`${id}-branches-hint`"
              placeholder="main, release/*"
              class="h-[38px] w-43 max-w-full rounded-lg border border-default bg-default px-2.5 text-sm text-highlighted disabled:opacity-60"
              @input="branchDraft = ($event.target as HTMLInputElement).value"
              @change="saveBranches(($event.target as HTMLInputElement).value)"
              @blur="branchDraft = null"
            >
            <p
              :id="`${id}-branches-hint`"
              class="w-full text-right text-xs text-muted max-sm:text-left"
            >
              {{ $t('connectors.cardMoves.branchesHint') }}
            </p>
          </template>
        </div>
      </div>
    </div>
  </div>
</template>
