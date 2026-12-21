<script setup lang="ts">
import type { CardStatus } from '#shared/constants/card'
import type { KindFilter } from '~/composables/useCardFilters'

// `statuses`: the status filter, on the backlog only (it holds no done cards; the board's columns are statuses).
const props = defineProps<{ projectId: string, statuses?: CardStatus[] }>()
const { ids, epicKeys, statuses: selectedStatuses, kinds, archived, count, labels, epics, status, refresh, toggle, toggleEpic, toggleStatus, toggleKind, toggleArchived } = useCardFilters(props.projectId)
// Archived labels only while still assigned (or selected): an unused one filters nothing.
const options = computed(() => labels.value.filter(label => !label.archived || label.cardCount > 0 || ids.value.includes(label.id)))
const open = ref(false)
// A group opens with the menu when it has a filter set; it then stays as the user leaves it, also on unchecking.
const kindValues: KindFilter[] = ['story', 'bug', 'unspecified']
const expanded = ref({ epic: false, kind: false, status: false })
watch(open, (isOpen) => {
  if (!isOpen) return
  expanded.value = { epic: epicKeys.value.length > 0, kind: kinds.value.length > 0, status: selectedStatuses.value.length > 0 }
  void refresh()
})
</script>

<template>
  <UPopover
    v-model:open="open"
    :content="{ align: 'start', side: 'bottom', sideOffset: 6, collisionPadding: 12 }"
    :ui="{ content: 'w-64 max-w-[calc(100vw-1.5rem)] p-1.5 bg-elevated rounded-[10px] shadow-md' }"
  >
    <UButton
      icon="i-tabler-filter"
      color="neutral"
      variant="outline"
      class="h-11 shrink-0 rounded-[9px] text-[13px] text-highlighted md:h-[34px]"
      :class="count && 'border-primary bg-tint ring-primary'"
      :aria-label="count ? $t('cards.filters.buttonActive', count) : undefined"
      data-label-filter
    >
      <span class="max-md:sr-only">{{ $t('cards.filters.button') }}</span>
      <span
        v-if="count"
        class="inline-grid h-4.5 min-w-4.5 place-items-center rounded-full bg-primary px-1 text-[11px] font-semibold text-inverted tabular-nums"
        aria-hidden="true"
        data-label-filter-count
      >{{ count }}</span>
    </UButton>
    <template #content>
      <fieldset
        class="m-0 flex flex-col border-0 p-0"
        data-label-filter-menu
      >
        <legend class="px-2 pt-1 pb-1.5 text-[11px] font-semibold tracking-wide text-dimmed uppercase">
          {{ $t('cards.filters.labels') }}
        </legend>
        <p
          v-if="status === 'error'"
          class="px-2 py-1.5 text-[13px] text-error"
        >
          {{ $t('cards.labels.loadError') }}
        </p>
        <p
          v-else-if="status !== 'pending' && !options.length"
          class="px-2 py-1.5 text-[13px] text-muted"
        >
          {{ $t('cards.filters.noLabels') }}
        </p>
        <label
          v-for="label in options"
          :key="label.id"
          class="flex min-h-8 cursor-pointer items-center gap-2.5 rounded-md px-2 text-[13px] text-highlighted hover:bg-tint has-focus-visible:outline-2 has-focus-visible:outline-primary"
          :data-label-filter-option="label.name"
        >
          <input
            type="checkbox"
            class="size-3.5 accent-(--ui-primary)"
            :checked="ids.includes(label.id)"
            @change="toggle(label.id)"
          >
          <span
            class="size-2.5 shrink-0 rounded-xs"
            :class="label.archived && 'border-[1.5px]'"
            :style="label.archived ? { borderColor: `var(--swatch-${label.color})` } : { backgroundColor: `var(--swatch-${label.color})` }"
            aria-hidden="true"
          />
          <span class="min-w-0 flex-1 truncate">{{ label.name }}</span>
          <span
            v-if="label.archived"
            class="text-xs text-dimmed"
          >{{ $t('cards.filters.archived') }}</span>
        </label>
      </fieldset>
      <details
        class="group mt-1 border-t border-default pt-1"
        data-epic-filter
        :open="expanded.epic"
        @toggle="expanded.epic = ($event.target as HTMLDetailsElement).open"
      >
        <summary class="flex min-h-8 cursor-pointer list-none items-center gap-2 rounded-md px-2 text-[13px] text-highlighted hover:bg-tint focus-visible:outline-2 focus-visible:outline-primary">
          <span class="flex-1">{{ $t('cards.filters.epic') }}</span>
          <span class="text-xs text-dimmed">{{ epicKeys.length ? epicKeys.length : $t('cards.filters.any') }}</span>
          <UIcon
            name="i-tabler-chevron-down"
            class="size-3.5 text-dimmed transition-transform group-open:rotate-180"
            aria-hidden="true"
          />
        </summary>
        <fieldset class="m-0 flex max-h-56 flex-col overflow-y-auto border-0 p-0">
          <legend class="sr-only">
            {{ $t('cards.filters.epic') }}
          </legend>
          <p
            v-if="!epics.length"
            class="px-2 py-1.5 text-[13px] text-muted"
          >
            {{ $t('cards.filters.noEpics') }}
          </p>
          <label
            v-for="epic in epics"
            :key="epic.key"
            class="flex min-h-8 cursor-pointer items-center gap-2.5 rounded-md px-2 text-[13px] text-highlighted hover:bg-tint has-focus-visible:outline-2 has-focus-visible:outline-primary"
            :data-epic-filter-option="epic.key"
          >
            <input
              type="checkbox"
              class="size-3.5 accent-(--ui-primary)"
              :checked="epicKeys.includes(epic.key)"
              @change="toggleEpic(epic.key)"
            >
            <span class="min-w-0 flex-1 truncate">{{ epic.title }}</span>
          </label>
        </fieldset>
      </details>
      <details
        class="group border-t border-default pt-1"
        data-kind-filter
        :open="expanded.kind"
        @toggle="expanded.kind = ($event.target as HTMLDetailsElement).open"
      >
        <summary class="flex min-h-8 cursor-pointer list-none items-center gap-2 rounded-md px-2 text-[13px] text-highlighted hover:bg-tint focus-visible:outline-2 focus-visible:outline-primary">
          <span class="flex-1">{{ $t('cards.filters.kind') }}</span>
          <span class="text-xs text-dimmed">{{ kinds.length ? kinds.length : $t('cards.filters.any') }}</span>
          <UIcon
            name="i-tabler-chevron-down"
            class="size-3.5 text-dimmed transition-transform group-open:rotate-180"
            aria-hidden="true"
          />
        </summary>
        <fieldset class="m-0 flex flex-col border-0 p-0">
          <legend class="sr-only">
            {{ $t('cards.filters.kind') }}
          </legend>
          <label
            v-for="value in kindValues"
            :key="value"
            class="flex min-h-8 cursor-pointer items-center gap-2.5 rounded-md px-2 text-[13px] text-highlighted hover:bg-tint has-focus-visible:outline-2 has-focus-visible:outline-primary"
            :data-kind-filter-option="value"
          >
            <input
              type="checkbox"
              class="size-3.5 accent-(--ui-primary)"
              :checked="kinds.includes(value)"
              @change="toggleKind(value)"
            >
            <CardKindIcon :kind="value === 'unspecified' ? null : value" />
            <span class="min-w-0 flex-1 truncate">{{ $t(`cards.kind.${value}`) }}</span>
          </label>
        </fieldset>
      </details>
      <details
        v-if="props.statuses"
        class="group border-t border-default pt-1"
        data-status-filter
        :open="expanded.status"
        @toggle="expanded.status = ($event.target as HTMLDetailsElement).open"
      >
        <summary class="flex min-h-8 cursor-pointer list-none items-center gap-2 rounded-md px-2 text-[13px] text-highlighted hover:bg-tint focus-visible:outline-2 focus-visible:outline-primary">
          <span class="flex-1">{{ $t('cards.filters.status') }}</span>
          <span class="text-xs text-dimmed">{{ selectedStatuses.length ? selectedStatuses.length : $t('cards.filters.any') }}</span>
          <UIcon
            name="i-tabler-chevron-down"
            class="size-3.5 text-dimmed transition-transform group-open:rotate-180"
            aria-hidden="true"
          />
        </summary>
        <fieldset class="m-0 flex flex-col border-0 p-0">
          <legend class="sr-only">
            {{ $t('cards.filters.status') }}
          </legend>
          <label
            v-for="value in props.statuses"
            :key="value"
            class="flex min-h-8 cursor-pointer items-center gap-2.5 rounded-md px-2 text-[13px] text-highlighted hover:bg-tint has-focus-visible:outline-2 has-focus-visible:outline-primary"
            :data-status-filter-option="value"
          >
            <input
              type="checkbox"
              class="size-3.5 accent-(--ui-primary)"
              :checked="selectedStatuses.includes(value)"
              @change="toggleStatus(value)"
            >
            <CardStatusIcon :status="value" />
            <span class="min-w-0 flex-1 truncate">{{ $t(`cards.detail.status.${value}`) }}</span>
          </label>
        </fieldset>
      </details>
      <!-- Backlog only, with the status filter: the archived issues in place of the sections. -->
      <label
        v-if="props.statuses"
        class="mt-1 flex min-h-8 cursor-pointer items-center gap-2.5 rounded-md border-t border-default px-2 pt-1 text-[13px] text-highlighted hover:bg-tint has-focus-visible:outline-2 has-focus-visible:outline-primary"
        data-archived-filter
      >
        <input
          type="checkbox"
          class="size-3.5 accent-(--ui-primary)"
          :checked="archived"
          @change="toggleArchived()"
        >
        <UIcon
          name="i-tabler-archive"
          class="size-3.5 text-dimmed"
          aria-hidden="true"
        />
        <span class="min-w-0 flex-1 truncate">{{ $t('cards.filters.archivedCards') }}</span>
      </label>
    </template>
  </UPopover>
</template>
