<script setup lang="ts">
import { THEMES, type ThemeMode } from '#shared/constants/themes'

defineProps<{ mode: ThemeMode, selected: string | undefined, labelledby: string }>()
defineEmits<{ pick: [theme: string] }>()
</script>

<template>
  <div
    role="group"
    :aria-labelledby="labelledby"
    class="grid grid-cols-[repeat(auto-fill,minmax(130px,1fr))] gap-2"
  >
    <button
      v-for="theme in THEMES[mode]"
      :key="theme.id"
      type="button"
      class="flex cursor-pointer flex-col gap-1.5 rounded-[10px] border border-default bg-accented p-2 text-start text-xs font-semibold aria-pressed:border-primary aria-pressed:ring-1 aria-pressed:ring-primary"
      :aria-pressed="selected === theme.id"
      @click="$emit('pick', theme.id)"
    >
      <span
        :data-theme-preview="theme.id"
        class="flex h-[22px] overflow-hidden rounded-md border border-default"
        aria-hidden="true"
      >
        <i class="flex-[3] bg-(--ui-bg)" />
        <i class="flex-1 bg-(--ui-bg-accented)" />
        <i class="flex-1 bg-(--cf-button)" />
        <i class="flex-1 bg-(--ui-primary)" />
        <i class="flex-1 bg-(--cf-tint)" />
        <i class="flex-1 bg-(--cf-type-epic)" />
      </span>
      {{ theme.name }}
    </button>
  </div>
</template>
