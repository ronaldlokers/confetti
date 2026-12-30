<script setup lang="ts">
import type { CardSummaryResponse, UpdateCardInput } from '#shared/contracts/card'
import type { CustomFieldResponse, CustomFieldValue } from '#shared/contracts/custom-field'
import type { ProjectStatusResponse } from '#shared/contracts/status'

/**
 * The editor of one table cell, open from the start: the issue page's own pickers and field editor.
 * `onSaved` and `onDone` are props, not emits: a save may finish after another cell took over and this one is gone.
 */
const props = defineProps<{
  card: CardSummaryResponse
  column: { id: string, field?: CustomFieldResponse }
  statuses: ProjectStatusResponse[]
  phone?: boolean
  onUpdate: (input: Omit<UpdateCardInput, 'customFields'>) => void
  onSaved: (value: CustomFieldValue | null) => void
  onDone: () => void
}>()

const open = ref(false)
const estimate = useTemplateRef('estimate')
const custom = useTemplateRef('custom')
const value = computed(() => props.card.customFields?.find(field => field.id === props.column.id)?.value)
const statusItems = computed(() => statusMenuItems(props.statuses, props.card, false, status => props.onUpdate({ status })))
// The editors that hold a typed draft get a Save button in the phone's sheet.
const typed = computed(() => props.column.id === 'estimate' || (!!props.column.field && props.column.field.type !== 'single_select'))

onMounted(() => {
  if (estimate.value) void estimate.value.edit()
  else if (custom.value) void custom.value.start()
  else open.value = true
})
// The custom field editor says itself when it is done, the others close their menu or input.
watch(open, (now) => {
  if (!now && !props.column.field) props.onDone()
})

function save() {
  if (custom.value) void custom.value.saveDraft()
  else estimate.value?.finishDraft()
}

function clear() {
  if (custom.value) void custom.value.clear()
  else estimate.value?.clear()
}
</script>

<template>
  <div
    :class="phone && '[&_[data-inline-clear]]:hidden'"
    @keydown.enter.stop
  >
    <UDropdownMenu
      v-if="column.id === 'status'"
      v-model:open="open"
      :items="statusItems"
    >
      <button
        type="button"
        class="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md px-2 text-xs"
        :class="STATUS_PILL[card.status]"
      >
        <CardStatusIcon :status="card.status" />
        {{ card.statusName }}
      </button>
    </UDropdownMenu>
    <CardPriorityPicker
      v-else-if="column.id === 'priority'"
      v-model:open="open"
      :model-value="card.priority ?? null"
      @update:model-value="onUpdate({ priority: $event })"
    />
    <CardDuePicker
      v-else-if="column.id === 'dueDate'"
      v-model:open="open"
      :model-value="card.dueDate ?? null"
      @update:model-value="onUpdate({ dueDate: $event })"
    />
    <CardEstimatePicker
      v-else-if="column.id === 'estimate'"
      ref="estimate"
      v-model:open="open"
      :model-value="card.estimate ?? null"
      detail
      @update:model-value="onUpdate({ estimate: $event })"
    />
    <CardCustomField
      v-else-if="column.field"
      ref="custom"
      :card-key="card.key"
      :field="column.field"
      :value="value"
      :read-only="false"
      :on-saved="onSaved"
      :on-done="onDone"
      cell
    />
    <div
      v-if="phone && typed"
      class="mt-3 flex gap-2"
    >
      <UButton
        color="neutral"
        variant="outline"
        class="h-12 flex-1 justify-center"
        data-table-clear
        @mousedown.prevent
        @click="clear()"
      >
        {{ $t('cards.customFields.clearShort') }}
      </UButton>
      <UButton
        class="h-12 flex-1 justify-center"
        data-table-save
        @mousedown.prevent
        @click="save()"
      >
        {{ $t('projects.table.save') }}
      </UButton>
    </div>
  </div>
</template>
