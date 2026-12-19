<script setup lang="ts">
import { ISSUE_KINDS, type IssueKind } from '#shared/constants/card'

const open = defineModel<boolean>('open', { default: false })
const kind = defineModel<IssueKind>({ required: true })
defineProps<{ disabled?: boolean, compact?: boolean }>()
</script>

<template>
  <CardOptionPicker
    v-model="kind"
    v-model:open="open"
    field="kind"
    empty="unspecified"
    :values="[null, ...ISSUE_KINDS]"
    :disabled="disabled"
    :compact="compact"
  >
    <template #default="{ value }">
      <CardKindIcon :kind="value" />
    </template>
  </CardOptionPicker>
</template>
