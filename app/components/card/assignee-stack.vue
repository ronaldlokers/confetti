<script setup lang="ts">
import type { CardAssignee } from '#shared/contracts/card'

const props = defineProps<{ assignees?: CardAssignee[] }>()
const { t, locale } = useI18n()

// Up to three avatars; four or more show two and a +N for the rest.
const people = computed(() => props.assignees ?? [])
const shown = computed(() => people.value.length > 3 ? people.value.slice(0, 2) : people.value)
const rest = computed(() => people.value.slice(shown.value.length))
const nameOf = (person: CardAssignee) => person.agent ? t('cards.assignees.agentName', { name: person.name }) : person.name
const label = computed(() => {
  const names = shown.value.map(person => person.name)
  return rest.value.length
    ? t('cards.assignees.stackMore', { names: names.join(', '), count: rest.value.length })
    : t('cards.assignees.stack', { names: new Intl.ListFormat(locale.value, { type: 'conjunction' }).format(names) })
})
</script>

<template>
  <span
    v-if="people.length"
    role="img"
    :aria-label="label"
    class="inline-flex flex-none items-center"
    data-assignee-stack
  >
    <span
      v-for="person in shown"
      :key="person.id"
      :title="nameOf(person)"
      class="relative -ms-1.5 inline-flex rounded-full ring-2 ring-(--stack-ring,var(--ui-bg-accented)) first:ms-0"
    >
      <CardAssigneeAvatar :person="person" />
    </span>
    <span
      v-if="rest.length"
      :title="rest.map(nameOf).join(', ')"
      class="relative -ms-1.5 inline-flex h-6 min-w-6 items-center justify-center rounded-full border border-default bg-elevated px-1.5 text-[10px] font-semibold text-muted ring-2 ring-(--stack-ring,var(--ui-bg-accented))"
    >+{{ rest.length }}</span>
  </span>
</template>
