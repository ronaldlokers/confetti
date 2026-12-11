<script setup lang="ts">
const props = defineProps<{ cardKey: string }>()

const parts = computed(() => {
  const split = props.cardKey.indexOf('-')
  return { prefix: props.cardKey.slice(0, split), number: props.cardKey.slice(split) }
})
</script>

<template>
  <span class="text-xs font-medium tabular-nums whitespace-nowrap"><span
    class="font-semibold text-primary"
    data-key-prefix
  >{{ parts.prefix }}</span><span class="text-dimmed">{{ parts.number }}</span></span>
</template>
