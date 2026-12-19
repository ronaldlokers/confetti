<script setup lang="ts">
const props = defineProps<{ date: string, done: boolean, detail?: boolean }>()
const { locale } = useI18n()
const today = useCalendarDay()
const state = computed(() => dueDateState(props.date, today.value, props.done))
const overdue = computed(() => state.value === 'late')
const formatted = computed(() => formatDate(props.date, locale.value, 'UTC'))
</script>

<template>
  <span
    v-if="!detail || overdue"
    class="shrink-0 whitespace-nowrap text-xs"
    :class="overdue ? 'font-medium text-error' : 'text-muted'"
  >
    <template v-if="detail">{{ $t('cards.due.overdue') }}</template>
    <time
      v-else
      :datetime="date"
    >{{ $t(`cards.due.${state}`, { date: formatted }) }}</time>
  </span>
</template>
