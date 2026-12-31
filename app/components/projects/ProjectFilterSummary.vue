<script setup lang="ts">
import type { CardStatus } from '#shared/constants/card'
import type { CardAssignee } from '#shared/contracts/card'

// "Showing 7 of 60 with any of [a11y ×] [api ×] [Epic: Sprints ×] · Clear filters", under the toolbar while filters
// narrow the cards. `assignees`: the people on the loaded cards, for the assignee chips.
const props = defineProps<{ projectId: string, shown?: number, total?: number, assignees?: CardAssignee[], sections?: { key: string, name: string }[] }>()
const {
  selected, selectedEpics, statuses, types, mainTypes, assignees: selectedAssignees, sections: selectedSections, me, archived, people,
  toggle, toggleEpic, toggleStatus, toggleType, toggleAssignee, toggleSection, toggleArchived, clear,
  customFields, fieldFilters, fieldError, setField
} = useCardFilters(props.projectId)
const { t } = useI18n()
const fieldText = useFieldFilterText()
// "Unassigned", "Me" (with the signed-in person's avatar), or the person by name; a stale link's person who left is a former member.
const assigneeChips = computed(() => {
  const known = people(props.assignees ?? [])
  return selectedAssignees.value.map((value) => {
    const person = value === 'me' ? me.value && { ...me.value, agent: false } : known.get(value)
    const name = value === 'unassigned' ? t('cards.assignees.none') : value === 'me' ? t('cards.filters.me') : person?.name ?? t('cards.filters.formerMember')
    return { value, name, person: value === 'unassigned' ? undefined : person }
  })
})
const chips = computed(() => [
  ...archived.value ? [{ key: 'archived', name: t('cards.filters.archivedCards'), remove: () => toggleArchived() }] : [],
  ...selectedEpics.value.map(epic => ({ key: `epic-${epic.key}`, name: t('cards.filters.epicChip', { title: epic.title }), remove: () => toggleEpic(epic.key) })),
  ...types.value.map(id => ({ key: `type-${id}`, name: t('cards.filters.typeChip', { type: mainTypes.value.find(type => type.id === id)?.name ?? '…' }), remove: () => toggleType(id) })),
  ...statuses.value.map(value => ({
    key: `status-${value}`,
    name: t('cards.filters.statusChip', { status: t(`cards.detail.status.${value}`) }),
    remove: () => toggleStatus(value as CardStatus)
  })),
  // The table passes its sections; a key it does not (yet) know shows as the key.
  ...props.sections
    ? selectedSections.value.map(key => ({ key: `section-${key}`, name: t('cards.filters.sectionChip', { name: props.sections!.find(item => item.key === key)?.name ?? key }), remove: () => toggleSection(key) }))
    : [],
  ...customFields.value.flatMap(field => fieldText.chips(field, fieldFilters.value.filter(filter => filter.fieldId === field.id))
    .map(chip => ({ key: chip.key, name: chip.name, remove: () => setField(field.id, chip.keep) })))
])
</script>

<template>
  <div
    class="mb-3 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-[13px] text-muted"
    data-filter-summary
  >
    <!-- The table loads a page at a time and has no total to show. -->
    <span v-if="shown === undefined">{{ $t('cards.filters.filteredBy') }}</span>
    <span
      v-else
      role="status"
      data-filter-showing
    >{{ archived ? $t('cards.filters.showingArchived', { shown }, shown) : $t('cards.filters.showing', { shown, total }) }}</span>
    <span v-if="selected.length && shown !== undefined">{{ $t('cards.filters.withAnyOf', selected.length) }}</span>
    <span
      v-for="label in selected"
      :key="label.id"
      class="inline-flex h-6 items-center gap-1.5 rounded-md border bg-elevated ps-2 text-xs font-medium text-highlighted"
      :class="label.archived ? 'border-dashed border-(--ui-text-dimmed)' : 'border-default'"
      :data-filter-chip="label.name"
    >
      <span
        class="size-2 shrink-0 rounded-xs"
        :class="label.archived && 'border-[1.5px]'"
        :style="label.archived ? { borderColor: `var(--swatch-${label.color})` } : { backgroundColor: `var(--swatch-${label.color})` }"
        aria-hidden="true"
      />
      <span class="max-w-35 truncate">{{ label.name }}</span>
      <button
        type="button"
        class="grid size-6 cursor-pointer place-items-center rounded-md text-dimmed hover:text-highlighted focus-visible:outline-2 focus-visible:outline-primary"
        :aria-label="$t('cards.filters.remove', { name: label.name })"
        @click="toggle(label.id)"
      >
        <UIcon
          name="i-tabler-x"
          class="size-3"
          aria-hidden="true"
        />
      </button>
    </span>
    <span v-if="assigneeChips.length">{{ $t('cards.filters.assigneeChips') }}</span>
    <span
      v-for="chip in assigneeChips"
      :key="`assignee-${chip.value}`"
      class="inline-flex h-6 items-center gap-1.5 rounded-md border border-default bg-elevated ps-1 text-xs font-medium text-highlighted"
      :data-filter-chip="chip.name"
    >
      <CardAssigneeAvatar
        v-if="chip.person"
        :person="chip.person"
        class="size-4.5!"
      />
      <UIcon
        v-else
        name="i-tabler-user"
        class="size-3.5 text-dimmed"
        aria-hidden="true"
      />
      <span class="max-w-35 truncate">{{ chip.name }}</span>
      <button
        type="button"
        class="grid size-6 cursor-pointer place-items-center rounded-md text-dimmed hover:text-highlighted focus-visible:outline-2 focus-visible:outline-primary"
        :aria-label="$t('cards.filters.removeAssignee', { name: chip.name })"
        @click="toggleAssignee(chip.value)"
      >
        <UIcon
          name="i-tabler-x"
          class="size-3"
          aria-hidden="true"
        />
      </button>
    </span>
    <span
      v-for="chip in chips"
      :key="chip.key"
      class="inline-flex h-6 items-center gap-1.5 rounded-md border border-default bg-elevated ps-2 text-xs font-medium text-highlighted"
      :data-filter-chip="chip.name"
    >
      <span class="max-w-45 truncate">{{ chip.name }}</span>
      <button
        type="button"
        class="grid size-6 cursor-pointer place-items-center rounded-md text-dimmed hover:text-highlighted focus-visible:outline-2 focus-visible:outline-primary"
        :aria-label="$t('cards.filters.remove', { name: chip.name })"
        @click="chip.remove()"
      >
        <UIcon
          name="i-tabler-x"
          class="size-3"
          aria-hidden="true"
        />
      </button>
    </span>
    <span
      v-if="fieldError"
      class="text-error"
      role="alert"
    >{{ $t('cards.filters.fieldsError') }}</span>
    <UButton
      color="neutral"
      variant="link"
      size="sm"
      class="px-1 text-[13px]"
      data-filter-clear
      @click="clear()"
    >
      {{ $t('cards.filters.clear') }}
    </UButton>
  </div>
</template>
