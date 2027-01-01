<script setup lang="ts">
import { allowsParent } from '#shared/constants/card'

// parentTypeId offers only the types that may sit under that collection type.
const props = defineProps<{ projectId: string, disabled?: boolean, compact?: boolean, parentTypeId?: string }>()
const open = defineModel<boolean>('open', { default: false })
/** The chosen Main type; null is the project's first one. */
const chosen = defineModel<string | null>({ required: true })

const { types: all } = useMainCardTypes(props.projectId)
const types = computed(() => all.value.filter(type => !type.archived && (!props.parentTypeId || allowsParent(type, props.parentTypeId))))
const find = (id: string | null) => types.value.find(type => type.id === id)
const selection = computed({
  get: () => chosen.value ?? types.value[0]?.id ?? null,
  set: value => (chosen.value = value)
})
</script>

<template>
  <CardOptionPicker
    v-model="selection"
    v-model:open="open"
    field="type"
    empty="none"
    :values="types.map(type => type.id)"
    :label-for="id => find(id)?.name ?? ''"
    :clearable="false"
    :disabled="disabled || !types.length"
    :compact="compact"
  >
    <template #default="{ value }">
      <CardTypeIcon
        type="issue"
        :card-type="find(value)"
      />
    </template>
  </CardOptionPicker>
</template>
