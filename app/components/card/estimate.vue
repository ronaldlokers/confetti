<script setup lang="ts">
defineProps<{ points: number }>()
</script>

<template>
  <span
    class="inline-flex h-5 flex-none items-center rounded-md border border-default px-1.5 text-[11px] font-semibold whitespace-nowrap text-muted tabular-nums"
    :title="$t('cards.estimate.title', points)"
  >{{ $t('cards.estimate.points', { points }, points) }}</span>
</template>
