<script setup lang="ts">
import type { BoardCardField } from '#shared/contracts/custom-field'

defineProps<{ fields: BoardCardField[] }>()
const { t, locale } = useI18n()

const display = (field: BoardCardField) => field.type === 'checkbox' ? t('cards.customFields.yes') : fieldValueText(field, locale.value, t)
// The tooltip names the field; a link shows its full address.
const title = (field: BoardCardField) => `${field.name}: ${field.type === 'url' ? field.value : display(field)}`
</script>

<template>
  <span
    class="flex min-w-0 flex-wrap gap-1"
    role="group"
    :aria-label="$t('cards.customFields.onBoard')"
  >
    <span
      v-for="field in fields"
      :key="field.id"
      class="inline-flex h-5 max-w-full min-w-0 items-center gap-1 rounded-md border border-default px-1.5 text-[11px]/[18px] whitespace-nowrap text-default"
      :title="title(field)"
      :data-board-field="field.name"
    >
      <template v-if="field.type === 'checkbox'">
        <UIcon
          name="i-tabler-check"
          class="size-3 shrink-0 text-success"
        />
        <span class="min-w-0 truncate">{{ field.name }}</span>
        <span class="sr-only">: {{ $t('cards.customFields.checked') }}</span>
      </template>
      <template v-else>
        <UIcon
          v-if="field.type === 'date' || field.rangeOf === 'date'"
          name="i-tabler-calendar"
          class="size-3 shrink-0 text-dimmed"
        />
        <span class="shrink-0 text-dimmed">{{ field.name }}</span>
        <span class="min-w-0 truncate tabular-nums">{{ display(field) }}</span>
      </template>
    </span>
  </span>
</template>
