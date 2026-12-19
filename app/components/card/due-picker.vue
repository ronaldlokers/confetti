<script setup lang="ts">
const props = defineProps<{ modelValue: string | null, disabled?: boolean, detail?: boolean, done?: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [value: string | null] }>()
const { locale } = useI18n()
const editing = ref(false)
const input = useTemplateRef('input')

async function edit() {
  editing.value = true
  await nextTick()
  input.value?.focus()
}

function onFocusOut(event: FocusEvent) {
  if (!props.detail || !editing.value) return
  if (event.relatedTarget instanceof Node && (event.currentTarget as HTMLElement).contains(event.relatedTarget)) return
  save()
}

function clear() {
  editing.value = false
  emit('update:modelValue', null)
}

function save() {
  const field = input.value
  if (!field || !field.reportValidity()) return
  editing.value = false
  const value = field.value || null
  if (value !== props.modelValue) emit('update:modelValue', value)
}
</script>

<template>
  <div
    class="flex flex-wrap items-center gap-1.5"
    @focusout="onFocusOut"
  >
    <template v-if="detail && !editing">
      <UButton
        color="neutral"
        variant="outline"
        size="sm"
        icon="i-tabler-calendar"
        :disabled="disabled"
        :aria-label="modelValue ? $t('cards.due.change', { date: formatDate(modelValue, locale, 'UTC') }) : $t('cards.due.set')"
        @click="edit"
      >
        {{ modelValue ? formatDate(modelValue, locale, 'UTC') : $t('cards.due.set') }}
      </UButton>
      <CardDueDate
        v-if="modelValue"
        :date="modelValue"
        :done="!!done"
        detail
      />
    </template>
    <template v-else>
      <input
        ref="input"
        type="date"
        min="0001-01-01"
        max="9999-12-31"
        class="h-7 rounded-md bg-default px-2 text-sm text-default ring ring-inset ring-accented focus-visible:outline-primary"
        :aria-label="$t('cards.due.label')"
        :value="modelValue ?? ''"
        :disabled="disabled"
        @change="!detail && save()"
        @keydown.enter.stop.prevent="save"
        @keydown.esc.stop="editing = false"
      >
      <UButton
        v-if="detail && modelValue"
        size="xs"
        color="neutral"
        variant="ghost"
        :disabled="disabled"
        @mousedown.prevent
        @click="clear"
      >
        {{ $t('cards.due.clear') }}
      </UButton>
    </template>
  </div>
</template>
