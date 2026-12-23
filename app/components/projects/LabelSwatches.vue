<script setup lang="ts">
import { LABEL_COLORS, type LabelColor } from '#shared/constants/project'

// Radio group over the shared palette; the caller wraps it in a fieldset with a legend.
defineProps<{ name: string }>()
const model = defineModel<LabelColor>({ required: true })
</script>

<template>
  <div class="flex flex-wrap gap-1.5">
    <label
      v-for="color in LABEL_COLORS"
      :key="color"
      class="grid size-6 cursor-pointer place-items-center rounded-full has-checked:ring-2 has-checked:ring-(--ui-text-highlighted) has-checked:ring-offset-2 has-checked:ring-offset-(--ui-bg-elevated) has-focus-visible:outline-2 has-focus-visible:outline-offset-4 has-focus-visible:outline-primary"
      :data-label-swatch-option="color"
    >
      <input
        v-model="model"
        type="radio"
        :name="name"
        :value="color"
        class="sr-only"
      >
      <span
        class="size-4.5 rounded-full"
        :style="{ backgroundColor: `var(--swatch-${color})` }"
      />
      <span class="sr-only">{{ $t(`projects.labels.colors.${color}`) }}</span>
    </label>
  </div>
</template>
