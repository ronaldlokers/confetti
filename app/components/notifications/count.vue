<script setup lang="ts">
defineProps<{ count: number }>()
</script>

<template>
  <span
    v-if="count"
    class="grid h-[18px] min-w-[18px] place-items-center rounded-full bg-button px-[5px] text-[11px]/none font-bold text-on-button"
    data-unread-count
  ><span>{{ count > 99 ? '99+' : count }}<span class="sr-only"> {{ $t('notifications.unread') }}</span></span></span>
</template>
