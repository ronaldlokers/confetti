<script setup lang="ts">
import type { CardPriority } from '#shared/constants/card'

const props = defineProps<{ priority?: CardPriority, named?: boolean }>()
const { t } = useI18n()
const icons = {
  none: { name: 'i-tabler-minus', color: 'text-muted' },
  low: { name: 'i-tabler-antenna-bars-3', color: 'text-dimmed' },
  medium: { name: 'i-tabler-antenna-bars-4', color: 'text-muted' },
  high: { name: 'i-tabler-antenna-bars-5', color: 'text-warning' },
  urgent: { name: 'i-tabler-alert-square-filled', color: 'text-error' }
}
const value = computed(() => props.priority ?? 'none')
const label = computed(() => props.named ? t('cards.priority.current', { selection: t(`cards.priority.${value.value}`) }) : undefined)
</script>

<template>
  <span
    class="inline-grid size-4 flex-none place-items-center"
    :class="icons[value].color"
    :role="named ? 'img' : undefined"
    :aria-label="label"
    :title="label"
    data-card-priority-icon
  >
    <UIcon
      :name="icons[value].name"
      class="size-3.5"
      aria-hidden="true"
    />
  </span>
</template>
