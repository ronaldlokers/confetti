<script setup lang="ts">
import { useProjectStore } from '~/stores/project'

defineProps<{ compact?: boolean }>()
const store = useProjectStore()
</script>

<template>
  <span
    v-if="store.boardLoaded"
    class="flex items-center gap-2 text-xs whitespace-nowrap text-muted"
    data-sprint-progress
  >
    <span
      class="h-1.5 flex-1 overflow-hidden rounded-full bg-accented md:flex-none"
      :class="compact ? 'md:w-30' : 'md:w-35'"
      aria-hidden="true"
    >
      <span
        class="block h-full rounded-full bg-(--cf-button)"
        :style="{ width: `${100 * store.sprintDone / (store.boardCards.length || 1)}%` }"
      />
    </span>
    {{ $t('sprint.progress', { done: store.sprintDone, total: store.boardCards.length }) }}
  </span>
</template>
