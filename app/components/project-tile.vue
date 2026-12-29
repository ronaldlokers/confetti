<script setup lang="ts">
// The project's key prefix as a small tile, used in the sidebar and the command menu (design: Sidebar).
const props = defineProps<{ prefix: string, current?: boolean }>()
</script>

<template>
  <span
    class="grid h-[22px] min-w-[22px] shrink-0 place-items-center rounded-[5px] px-0.5 text-[11px] font-bold"
    :class="props.current ? 'bg-tint text-primary' : 'bg-accented text-muted'"
    aria-hidden="true"
    data-project-tile
  >{{ props.prefix }}</span>
</template>
