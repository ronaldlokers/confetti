<script setup lang="ts">
import type { CardStatus } from '#shared/constants/card'

defineProps<{ status: CardStatus }>()
</script>

<template>
  <svg
    viewBox="0 0 14 14"
    class="size-3.5 shrink-0"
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
      class="text-[#8a3c00] dark:text-[#ffb35c]"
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
      class="text-[#7e22ce] dark:text-[#9333ea]"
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
        stroke="#fff"
        stroke-width="1.5"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </g>
  </svg>
</template>
