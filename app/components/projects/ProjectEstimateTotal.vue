<script setup lang="ts">
withDefaults(defineProps<{ total?: { points: number, unestimated: number } }>(), {
  total: () => ({ points: 0, unestimated: 0 })
})
</script>

<template>
  <span
    class="text-xs font-normal whitespace-nowrap text-muted tabular-nums"
    :aria-label="$t('cards.estimate.summary', total, total.points)"
  >{{ $t('cards.estimate.total', total, total.points) }}</span>
</template>
