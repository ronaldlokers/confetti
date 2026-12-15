<script setup lang="ts">
const props = defineProps<{ projectId: string }>()
const { ids, labels, status, refresh, toggle } = useLabelFilter(props.projectId)
// Archived labels only while still assigned (or selected): an unused one filters nothing.
const options = computed(() => labels.value.filter(label => !label.archived || label.cardCount > 0 || ids.value.includes(label.id)))
const open = ref(false)
watch(open, (isOpen) => {
  if (isOpen) void refresh()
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
      :class="ids.length && 'border-primary bg-tint ring-primary'"
      :aria-label="ids.length ? $t('cards.filters.buttonActive', ids.length) : undefined"
      data-label-filter
    >
      <span class="max-md:sr-only">{{ $t('cards.filters.button') }}</span>
      <span
        v-if="ids.length"
        class="inline-grid h-4.5 min-w-4.5 place-items-center rounded-full bg-primary px-1 text-[11px] font-semibold text-inverted tabular-nums"
        aria-hidden="true"
        data-label-filter-count
      >{{ ids.length }}</span>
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
    </template>
  </UPopover>
</template>
