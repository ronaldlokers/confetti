<script setup lang="ts">
import { THEMES, type ThemeMode } from '#shared/constants/themes'

const props = defineProps<{ mode: ThemeMode, selected: string | undefined, labelledby: string }>()
defineEmits<{ pick: [theme: string] }>()

const STRIPES = ['bg-(--ui-bg-accented)', 'bg-(--cf-button)', 'bg-(--ui-primary)', 'bg-(--cf-tint)', 'bg-(--cf-type-epic)']
// The colour-blind themes share Confetti's surfaces: their tiles show what differs.
const STATE_STRIPES = ['bg-(--cf-done)', 'bg-(--cf-progress)', 'bg-(--ui-warning)', 'bg-(--ui-error)', 'bg-(--cf-type-epic)']
const groups = computed(() => [false, true].map(colorBlind => ({
  colorBlind,
  themes: THEMES[props.mode].filter(theme => 'colorBlind' in theme === colorBlind)
})))
</script>

<template>
  <div
    role="group"
    :aria-labelledby="labelledby"
    class="space-y-2"
  >
    <template
      v-for="group in groups"
      :key="String(group.colorBlind)"
    >
      <p
        v-if="group.colorBlind"
        class="pt-1 text-xs font-semibold text-muted"
      >
        {{ $t('themes.colorBlind') }}
      </p>
      <div class="grid grid-cols-[repeat(auto-fill,minmax(130px,1fr))] gap-2">
        <button
          v-for="theme in group.themes"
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
            <i
              v-for="stripe in group.colorBlind ? STATE_STRIPES : STRIPES"
              :key="stripe"
              class="flex-1"
              :class="stripe"
            />
          </span>
          {{ theme.name }}
        </button>
      </div>
    </template>
  </div>
</template>
