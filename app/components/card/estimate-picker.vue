<script setup lang="ts">
import { estimateSchema } from '#shared/contracts/card'

const props = defineProps<{ modelValue: number | null, disabled?: boolean, detail?: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [value: number | null] }>()
const open = defineModel<boolean>('open', { default: false })
const input = useTemplateRef<HTMLInputElement>('input')
const trigger = useTemplateRef<HTMLButtonElement>('trigger')
const errorId = useId()
const draft = ref('')
const badInput = ref(false)
const invalid = computed(() => badInput.value || (draft.value !== '' && !estimateSchema.safeParse(Number(draft.value)).success))

function updateDraft(event: Event) {
  const field = event.target as HTMLInputElement
  draft.value = field.value
  badInput.value = field.validity.badInput
}

async function edit() {
  badInput.value = false
  draft.value = draftBefore = props.modelValue?.toString() ?? ''
  open.value = true
  await nextTick()
  input.value?.focus()
  input.value?.select()
}

function finish(value: number | null, restoreFocus = true) {
  open.value = false
  if (value !== props.modelValue) emit('update:modelValue', value)
  if (restoreFocus) nextTick(() => trigger.value?.focus())
}

// An untouched draft keeps the current value, which someone else may have changed meanwhile.
let draftBefore = ''
function finishDraft(restoreFocus = true) {
  if (!invalid.value) finish(draft.value && draft.value !== draftBefore ? Number(draft.value) : props.modelValue, restoreFocus)
}

defineExpose({ invalid: computed(() => open.value && invalid.value), edit, finishDraft, clear: () => finish(null, false) })

function onFocusOut(event: FocusEvent) {
  if (!open.value || (event.currentTarget as HTMLElement).contains(event.relatedTarget as Node | null)) return
  finishDraft(false)
}
</script>

<template>
  <div
    v-if="open"
    @focusout="onFocusOut"
    @keydown.esc.stop.prevent="finish(modelValue)"
  >
    <div class="flex items-center gap-1.5">
      <input
        ref="input"
        type="number"
        min="1"
        step="1"
        inputmode="numeric"
        :value="draft"
        :aria-label="$t('cards.estimate.input')"
        :aria-invalid="invalid"
        :aria-describedby="invalid ? errorId : undefined"
        class="h-8 w-[72px] rounded-lg border border-default bg-default px-2 text-[13px] text-highlighted outline-none focus:ring-3 aria-invalid:border-error aria-invalid:ring-error/10 focus:aria-invalid:border-error focus:aria-invalid:ring-error/10 focus:aria-[invalid=false]:border-primary focus:aria-[invalid=false]:ring-primary/10"
        @input="updateDraft"
        @keydown.enter.stop.prevent="finishDraft()"
      >
      <span class="text-[13px] text-muted">{{ $t('cards.estimate.unit', Number(draft)) }}</span>
      <UButton
        color="neutral"
        variant="ghost"
        icon="i-tabler-x"
        size="xs"
        data-inline-clear
        :aria-label="$t('cards.estimate.clear')"
        @mousedown.prevent
        @click="finish(null)"
      />
    </div>
    <p
      v-if="invalid"
      :id="errorId"
      role="alert"
      class="mt-1 flex items-start gap-1 text-xs text-error"
    >
      <UIcon
        name="i-tabler-alert-square-filled"
        class="mt-0.5 size-[13px] shrink-0"
      />
      {{ $t('cards.estimate.invalid') }}
    </p>
  </div>
  <div
    v-else
    class="inline-flex items-center gap-1.5 rounded-lg border border-default bg-default text-[13px] font-medium text-muted"
    :class="detail ? 'h-[30px] max-md:h-11 max-md:w-full max-md:border-0 max-md:bg-transparent' : 'h-9 rounded-full px-0.5'"
  >
    <button
      ref="trigger"
      type="button"
      class="flex h-full flex-1 cursor-pointer items-center gap-1.5 rounded-[inherit] px-2 whitespace-nowrap hover:bg-elevated disabled:cursor-default"
      :disabled="disabled"
      :aria-label="modelValue ? $t('cards.estimate.change', { points: modelValue }, modelValue) : undefined"
      @click="edit"
    >
      <template v-if="detail && modelValue">
        <CardEstimate :points="modelValue" />
        <UIcon
          name="i-tabler-chevron-down"
          class="hidden size-3 md:block"
        />
        <UIcon
          name="i-tabler-chevron-right"
          class="ms-auto size-3.5 text-dimmed md:hidden"
        />
      </template>
      <template v-else-if="modelValue">
        {{ $t('cards.estimate.points', { points: modelValue }, modelValue) }}
      </template>
      <template v-else>
        <UIcon
          :name="detail ? 'i-tabler-plus' : 'i-tabler-hash'"
          class="size-3.5"
        />
        {{ $t(detail ? 'cards.estimate.add' : 'cards.estimate.label') }}
      </template>
    </button>
    <UButton
      v-if="!detail && modelValue"
      color="neutral"
      variant="ghost"
      icon="i-tabler-x"
      class="me-1 size-6 justify-center rounded-full"
      :aria-label="$t('cards.estimate.clear')"
      :disabled="disabled"
      @click="finish(null)"
    />
  </div>
</template>
