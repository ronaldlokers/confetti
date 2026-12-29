<script setup lang="ts">
// One group of the filter menu (Assignee, Epic, Kind, Status): a row showing what is set, opening the group's options
// in a popover beside the menu. Attributes go to the row.
defineOptions({ inheritAttrs: false })
defineProps<{ label: string, summary: string, active: boolean }>()
const open = defineModel<boolean>('open', { default: false })
// A phone has no room beside the menu, so the options open under their row.
const phone = useIsPhone()
</script>

<template>
  <UPopover
    v-model:open="open"
    :content="{ side: phone ? 'bottom' : 'right', align: 'start', sideOffset: 8, collisionPadding: 12 }"
    :ui="{ content: 'w-70 max-w-[calc(100vw-1.5rem)] p-1.5 bg-elevated rounded-[10px] shadow-md' }"
  >
    <button
      v-bind="$attrs"
      type="button"
      class="flex min-h-8 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-start text-[13px] text-highlighted hover:bg-tint focus-visible:outline-2 focus-visible:outline-primary"
      :class="open && 'bg-tint'"
    >
      <span class="flex-1">{{ label }}</span>
      <span
        class="max-w-32 truncate text-xs"
        :class="active ? 'text-muted' : 'text-dimmed'"
      >{{ summary }}</span>
      <UIcon
        name="i-tabler-chevron-right"
        class="size-3.5 shrink-0"
        :class="active ? 'text-muted' : 'text-dimmed'"
        aria-hidden="true"
      />
    </button>
    <template #content>
      <fieldset class="m-0 flex max-h-80 flex-col overflow-y-auto border-0 p-0">
        <legend class="sr-only">
          {{ label }}
        </legend>
        <slot />
      </fieldset>
    </template>
  </UPopover>
</template>
