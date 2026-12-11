<script setup lang="ts">
// The project's key prefix as a small tile, used in the sidebar and the command menu (design: Sidebar).
const props = defineProps<{ prefix: string, current?: boolean }>()
</script>

<template>
  <span
    class="grid size-[22px] shrink-0 place-items-center rounded-[5px] font-bold"
    :class="[
      props.prefix.length > 3 ? 'text-[8px]' : 'text-[9px]',
      props.current ? 'bg-tint text-primary' : 'bg-accented text-muted'
    ]"
    aria-hidden="true"
    data-project-tile
  >{{ props.prefix }}</span>
</template>
