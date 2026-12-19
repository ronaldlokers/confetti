<script setup lang="ts">
import { CARD_PRIORITIES, type CardPriority } from '#shared/constants/card'

const options = [null, ...CARD_PRIORITIES].reverse()
const open = defineModel<boolean>('open', { default: false })
const priority = defineModel<CardPriority>({ required: true })
defineProps<{ disabled?: boolean, compact?: boolean }>()
</script>

<template>
  <CardOptionPicker
    v-model="priority"
    v-model:open="open"
    field="priority"
    empty="none"
    :values="options"
    :disabled="disabled"
    :compact="compact"
  >
    <template #default="{ value }">
      <CardPriorityIcon :priority="value" />
    </template>
  </CardOptionPicker>
</template>
