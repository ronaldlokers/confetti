<script setup lang="ts">
import type { CardLabelResponse } from '#shared/contracts/card'

const props = defineProps<{ labels: CardLabelResponse[] }>()
const { t } = useI18n()

// At most 3 label chips; the rest fold into a "+N" chip that names them.
const shown = computed(() => props.labels.slice(0, 3))
const hidden = computed(() => props.labels.slice(3))
const more = computed(() => t('cards.labels.more', {
  count: hidden.value.length,
  names: hidden.value.map(label => label.archived ? `${label.name} ${t('cards.labels.archivedOnCard')}` : label.name).join(', ')
}, hidden.value.length))
</script>

<template>
  <span class="flex min-w-0 flex-wrap gap-1">
    <span class="sr-only">{{ $t('cards.labels.onCard') }}</span>
    <span
      v-for="label in shown"
      :key="label.id"
      class="inline-flex h-5 max-w-full items-center gap-1.5 rounded-[5px] border px-1.5 text-xs/none font-medium text-muted"
      :class="label.archived ? 'border-dashed border-(--ui-text-dimmed)' : 'border-default bg-elevated'"
      :title="label.archived ? `${label.name} ${$t('cards.labels.archivedOnCard')}` : label.name"
      :data-board-label="label.name"
      :data-archived="label.archived || undefined"
    >
      <span
        class="size-2 shrink-0 rounded-xs"
        :class="label.archived && 'border-[1.5px]'"
        :style="label.archived ? { borderColor: `var(--swatch-${label.color})` } : { backgroundColor: `var(--swatch-${label.color})` }"
        aria-hidden="true"
      />
      <span class="max-w-35 truncate">{{ label.name }}</span>
      <span
        v-if="label.archived"
        class="sr-only"
      >{{ $t('cards.labels.archivedOnCard') }}</span>
    </span>
    <span
      v-if="hidden.length"
      class="inline-flex h-5 items-center rounded-[5px] border border-default bg-elevated px-1.5 text-xs/none font-medium text-muted tabular-nums"
      :title="more"
      data-board-label-more
    >
      <span aria-hidden="true">+{{ hidden.length }}</span>
      <span class="sr-only">{{ more }}</span>
    </span>
  </span>
</template>
