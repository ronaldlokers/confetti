<script setup lang="ts">
import type { IssueKind } from '#shared/constants/card'

const props = defineProps<{ kind?: IssueKind, named?: boolean }>()
const { t } = useI18n()
const icons = {
  unspecified: { name: 'i-tabler-circle-dashed', color: 'text-dimmed' },
  story: { name: 'i-tabler-bookmark', color: 'text-(color:--swatch-green)' },
  bug: { name: 'i-tabler-bug', color: 'text-(color:--swatch-red)' }
}
const value = computed(() => props.kind ?? 'unspecified')
const label = computed(() => props.named ? t(`cards.kind.${value.value}`) : undefined)
</script>

<template>
  <span
    class="inline-grid size-4 flex-none place-items-center"
    :class="icons[value].color"
    :role="named ? 'img' : undefined"
    :aria-label="label"
    :title="label"
    data-card-kind-icon
  >
    <UIcon
      :name="icons[value].name"
      class="size-3.5"
      aria-hidden="true"
    />
  </span>
</template>
