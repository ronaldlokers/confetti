<script setup lang="ts">
import type { CustomFieldFilter } from '#shared/contracts/card'
import type { CustomFieldResponse } from '#shared/contracts/custom-field'

// The filter menu's custom fields: a row per active field (URL fields cannot be filtered), its control beside the menu.
// `open`: the menu's one open group, so only one popover shows. Typed values apply on Enter or on leaving the input.
const props = defineProps<{ projectId: string }>()
const open = defineModel<string>('open')
const { customFields, fieldFilters, setField } = useCardFilters(props.projectId)
const { summary } = useFieldFilterText()

const groupOf = (field: CustomFieldResponse) => `field:${field.id}`
const toggleOpen = (field: CustomFieldResponse, value: boolean) => {
  if (value) open.value = groupOf(field)
  else if (open.value === groupOf(field)) open.value = undefined
}
const own = (field: CustomFieldResponse) => fieldFilters.value.filter(filter => filter.fieldId === field.id)
const valueOf = (field: CustomFieldResponse, op: CustomFieldFilter['op']) => own(field).find(filter => filter.op === op)?.value ?? ''
const checked = (field: CustomFieldResponse, value: string) => own(field).some(filter => filter.value === value)
const toggle = (field: CustomFieldResponse, value: string) => setField(field.id, checked(field, value)
  ? own(field).filter(filter => filter.value !== value)
  : [...own(field), { op: 'is', value }])
const choices = (field: CustomFieldResponse) => field.type === 'checkbox' ? [{ id: 'true' }, { id: 'false' }] : field.options

// What is typed but not applied yet. Without it, any re-render puts the applied value back over the typing.
const drafts = reactive<Record<string, string | undefined>>({})
const draftOf = (field: CustomFieldResponse, op: CustomFieldFilter['op']) => `${field.id}:${op}`

async function apply(field: CustomFieldResponse, op: CustomFieldFilter['op'], event: Event) {
  const input = event.target as HTMLInputElement
  const value = input.value.trim()
  // Half a number or date is no change.
  if (input.validity.badInput || (value && !isFieldFilterValue(field, value))) return
  if (value !== valueOf(field, op)) await setField(field.id, [...own(field).filter(filter => filter.op !== op), ...value ? [{ op, value }] : []])
  drafts[draftOf(field, op)] = undefined
}
const inputType = (field: CustomFieldResponse) => fieldKind(field) === 'date' ? 'date' : field.type === 'text' ? 'text' : 'number'
const bounds = (field: CustomFieldResponse) => field.type === 'text'
  ? [{ op: 'contains' as const, label: 'cards.filters.fieldContains' }]
  : [{ op: 'gte' as const, label: 'cards.filters.fieldFrom' }, { op: 'lte' as const, label: 'cards.filters.fieldTo' }]
</script>

<template>
  <div
    v-if="customFields.length"
    class="mt-1 flex flex-col border-t border-default pt-1"
    data-field-filters
  >
    <span class="px-2 pt-1 pb-1.5 text-[11px] font-semibold tracking-wide text-dimmed uppercase">{{ $t('cards.filters.fields') }}</span>
    <ProjectsProjectFilterGroup
      v-for="field in customFields"
      :key="field.id"
      :open="open === groupOf(field)"
      :label="field.name"
      :summary="own(field).length ? summary(field, own(field)) : $t('cards.filters.any')"
      :active="own(field).length > 0"
      :data-field-filter="field.name"
      @update:open="toggleOpen(field, $event)"
    >
      <template v-if="field.type === 'checkbox' || field.type === 'single_select'">
        <label
          v-for="choice in choices(field)"
          :key="choice.id"
          class="flex min-h-8 cursor-pointer items-center gap-2.5 rounded-md px-2 text-[13px] text-highlighted hover:bg-tint has-focus-visible:outline-2 has-focus-visible:outline-primary"
        >
          <input
            type="checkbox"
            class="size-3.5 accent-(--ui-primary)"
            :checked="checked(field, choice.id)"
            @change="toggle(field, choice.id)"
          >
          <span class="min-w-0 flex-1 truncate">{{ 'name' in choice ? choice.name : $t(choice.id === 'true' ? 'cards.customFields.yes' : 'cards.customFields.no') }}</span>
        </label>
      </template>
      <div
        v-else
        class="flex gap-2 p-1"
        :class="fieldKind(field) === 'date' && 'flex-col'"
      >
        <label
          v-for="bound in bounds(field)"
          :key="bound.op"
          class="flex min-w-0 flex-1 flex-col gap-1 text-xs font-medium text-muted"
        >
          {{ field.currency ? $t('cards.filters.fieldCurrency', { label: $t(bound.label), currency: field.currency }) : $t(bound.label) }}
          <input
            :type="inputType(field)"
            step="any"
            maxlength="500"
            class="h-8 w-full rounded-lg border border-default bg-default px-2 text-[13px] text-highlighted focus-visible:outline-2 focus-visible:outline-primary"
            :value="drafts[draftOf(field, bound.op)] ?? valueOf(field, bound.op)"
            :data-field-filter-input="bound.op"
            @input="drafts[draftOf(field, bound.op)] = ($event.target as HTMLInputElement).value"
            @keydown.enter="apply(field, bound.op, $event)"
            @blur="apply(field, bound.op, $event)"
          >
        </label>
      </div>
    </ProjectsProjectFilterGroup>
  </div>
</template>
