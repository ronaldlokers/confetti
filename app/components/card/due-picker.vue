<script setup lang="ts">
import { parseDate } from '@internationalized/date'

const props = defineProps<{ modelValue: string | null, disabled?: boolean, detail?: boolean, done?: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [value: string | null] }>()
const open = defineModel<boolean>('open', { default: false })
const { locale, t } = useI18n()
const date = computed(() => props.modelValue ? parseDate(props.modelValue) : undefined)
const label = computed(() => props.modelValue
  ? formatDate(props.modelValue, locale.value, 'UTC')
  : t(props.detail ? 'cards.due.set' : 'cards.due.label'))

function select(value: string | null) {
  open.value = false
  if (value !== props.modelValue) emit('update:modelValue', value)
}
</script>

<template>
  <div class="flex flex-wrap items-center gap-1.5">
    <UPopover v-model:open="open">
      <UButton
        color="neutral"
        variant="outline"
        size="sm"
        icon="i-tabler-calendar"
        :disabled="disabled"
        :aria-label="modelValue ? $t('cards.due.change', { date: label }) : label"
      >
        {{ label }}
      </UButton>
      <template #content>
        <div
          class="p-2"
          data-due-calendar
        >
          <UCalendar
            :model-value="date"
            :week-starts-on="1"
            weekday-format="short"
            prev-month-icon="i-tabler-chevron-left"
            next-month-icon="i-tabler-chevron-right"
            prev-year-icon="i-tabler-chevrons-left"
            next-year-icon="i-tabler-chevrons-right"
            :disabled="disabled"
            prevent-deselect
            @update:model-value="select($event?.toString() ?? null)"
          />
          <UButton
            v-if="modelValue"
            color="neutral"
            variant="ghost"
            :disabled="disabled"
            @click="select(null)"
          >
            {{ $t('cards.due.clear') }}
          </UButton>
        </div>
      </template>
    </UPopover>
    <CardDueDate
      v-if="detail && modelValue"
      :date="modelValue"
      :done="!!done"
      detail
    />
  </div>
</template>
