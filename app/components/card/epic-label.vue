<script setup lang="ts">
defineProps<{ epic: { key: string, title: string } }>()
</script>

<template>
  <span class="flex min-w-0 items-center gap-1.5 text-xs text-muted">
    <span
      class="size-2 shrink-0 rounded-full"
      :style="{ backgroundColor: epicColor(epic.key) }"
      aria-hidden="true"
    />
    <span class="truncate">{{ epic.title }}</span>
  </span>
</template>
