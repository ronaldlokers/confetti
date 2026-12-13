<script setup lang="ts">
import type { CardStatus } from '#shared/constants/card'

withDefaults(defineProps<{ status: CardStatus, size?: string }>(), { size: 'size-3.5' })
</script>

<template>
  <svg
    viewBox="0 0 14 14"
    class="shrink-0"
    :class="size"
    :data-status-icon="status"
    aria-hidden="true"
  >
    <circle
      v-if="status === 'todo'"
      cx="7"
      cy="7"
      r="5.5"
      fill="none"
      stroke="currentColor"
      stroke-width="1.5"
      class="text-muted"
    />
    <g
      v-else-if="status === 'in_progress'"
      class="text-progress"
    >
      <circle
        cx="7"
        cy="7"
        r="5.5"
        fill="none"
        stroke="currentColor"
        stroke-width="1.5"
      />
      <path
        d="M7 3.5a3.5 3.5 0 0 1 0 7z"
        fill="currentColor"
      />
    </g>
    <g
      v-else
      class="text-done"
    >
      <circle
        cx="7"
        cy="7"
        r="7"
        fill="currentColor"
      />
      <path
        d="M4 7.2l2 2 4-4.2"
        fill="none"
        class="stroke-on-solid"
        stroke-width="1.5"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </g>
  </svg>
</template>
