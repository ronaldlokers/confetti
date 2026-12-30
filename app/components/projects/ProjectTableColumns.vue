<script setup lang="ts">
// The column chooser's checkboxes, in a popover on wide screens and a bottom sheet on phones.
defineProps<{ columns: { id: string, label: string }[], fields: { id: string, label: string }[], hidden: string[], phone?: boolean }>()
const emit = defineEmits<{ toggle: [id: string] }>()
const row = 'flex min-h-8 items-center gap-2.5 rounded-md px-2 text-[13px] text-highlighted max-md:min-h-11'
const choice = `${row} cursor-pointer hover:bg-tint has-focus-visible:outline-2 has-focus-visible:outline-primary`
</script>

<template>
  <fieldset class="m-0 flex flex-col border-0 p-0">
    <legend class="sr-only">
      {{ $t('projects.table.columns') }}
    </legend>
    <label
      v-for="name in phone ? ['keyAndTitle'] : ['key', 'titleColumn']"
      :key="name"
      :class="row"
    >
      <input
        type="checkbox"
        class="size-3.5 accent-(--ui-primary)"
        checked
        disabled
      >
      <span class="min-w-0 flex-1 truncate">{{ $t(`projects.table.${name}`) }}</span>
      <span class="text-xs text-dimmed">{{ $t('projects.table.alwaysShown') }}</span>
    </label>
    <template
      v-for="(group, index) in [columns, fields]"
      :key="index"
    >
      <span
        v-if="index && group.length"
        class="mt-1 border-t border-default px-2 pt-2 pb-1 text-[11px] font-semibold tracking-wide text-dimmed uppercase"
      >{{ $t('projects.table.fields') }}</span>
      <label
        v-for="column in group"
        :key="column.id"
        :class="choice"
        :data-table-column-option="column.label"
      >
        <input
          type="checkbox"
          class="size-3.5 accent-(--ui-primary)"
          :checked="!hidden.includes(column.id)"
          @change="emit('toggle', column.id)"
        >
        <span class="min-w-0 flex-1 truncate">{{ column.label }}</span>
      </label>
    </template>
  </fieldset>
</template>
