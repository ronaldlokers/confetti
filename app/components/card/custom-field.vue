<script setup lang="ts">
import { DropdownMenu } from 'reka-ui/namespaced'

import { customFieldValueSchemas, type CustomFieldResponse } from '#shared/contracts/custom-field'
import { useProjectStore } from '~/stores/project'

type Value = string | number | boolean

// `cell` drops the label, for the table; `onSaved` and `onDone` are props so they also run after the cell is gone.
const props = defineProps<{ cardKey: string, field: CustomFieldResponse, value?: Value, readOnly: boolean, cell?: boolean, onSaved?: (value: Value | null) => void, onDone?: () => void }>()
const { t, locale } = useI18n()
const toast = useToast()
const projectStore = useProjectStore()
const errorId = useId()
const trigger = useTemplateRef<HTMLButtonElement>('trigger')
const input = useTemplateRef<HTMLInputElement>('input')
const editing = ref(false)
const saving = ref(false)
const menuOpen = ref(false)
const draft = ref('')
const badInput = ref(false)
// What a save in flight writes, shown disabled until the store has it.
const pending = ref<Value | null>(null)

const type = computed(() => props.field.type)
const lowerName = computed(() => props.field.name.toLocaleLowerCase(locale.value))
const hasValue = computed(() => props.value !== undefined)

function display(value: Value) {
  switch (type.value) {
    case 'url': return String(value).replace(/^https?:\/\//, '').replace(/\/$/, '')
    case 'currency': return formatCurrency(String(value), locale.value, props.field.currency!)
    case 'date': return formatDate(String(value), locale.value, 'UTC')
    case 'single_select': return props.field.options.find(option => option.id === value)?.name ?? ''
    default: return String(value)
  }
}
const shown = computed(() => hasValue.value ? display(props.value!) : '')
const label = computed(() => hasValue.value
  ? t(type.value === 'url' ? 'cards.customFields.edit' : 'cards.customFields.current', { name: props.field.name, value: shown.value })
  : t('cards.customFields.set', { name: props.field.name }))

/** The draft as a value to save (null clears it), or undefined when it is not a valid value. */
const parsed = computed<{ value: string | number | null } | undefined>(() => {
  if (badInput.value) return undefined
  const text = draft.value.trim()
  if (!text) return { value: null }
  if (type.value === 'number') return Number.isFinite(Number(text)) ? { value: Number(text) } : undefined
  if (type.value === 'currency') {
    const amount = parseCurrencyInput(text, locale.value, props.field.currency!)
    return amount === null ? undefined : { value: amount }
  }
  const schema = type.value === 'text' ? customFieldValueSchemas.text : type.value === 'url' ? customFieldValueSchemas.url : customFieldValueSchemas.date
  return schema.safeParse(text).success ? { value: text } : undefined
})
const invalid = computed(() => editing.value && !parsed.value)
const inputClass = 'h-8 w-full rounded-lg border border-default bg-default px-2 text-[13px] text-highlighted outline-none focus:ring-3 aria-invalid:border-error aria-invalid:ring-error/10 focus:aria-invalid:border-error focus:aria-invalid:ring-error/10 focus:aria-[invalid=false]:border-primary focus:aria-[invalid=false]:ring-primary/10'

async function edit() {
  const value = props.value
  draft.value = draftBefore = value === undefined ? '' : type.value === 'currency' ? currencyInputValue(String(value), locale.value) : String(value)
  badInput.value = false
  editing.value = true
  await nextTick()
  input.value?.focus()
  input.value?.select()
}

async function save(value: Value | null, restoreFocus = true) {
  if (saving.value) return
  if (value === (props.value ?? null)) {
    editing.value = false
    return
  }
  saving.value = true
  pending.value = value
  try {
    await projectStore.updateCardCustomField(props.cardKey, props.field, value)
    props.onSaved?.(value)
    editing.value = false
    if (restoreFocus) await nextTick(() => trigger.value?.focus())
  } catch {
    toast.add({ title: t('cards.detail.updateError.title'), description: t('cards.detail.updateError.description'), color: 'error' })
  } finally {
    saving.value = false
    pending.value = null
  }
}

// An untouched draft saves nothing: someone else may have changed the value meanwhile.
let draftBefore = ''
async function saveDraft(restoreFocus = true) {
  if (!parsed.value) return
  if (draft.value === draftBefore) editing.value = false
  else await save(parsed.value.value, restoreFocus)
}

function cancel() {
  editing.value = false
  void nextTick(() => trigger.value?.focus())
}

function onInput(event: Event) {
  const element = event.target as HTMLInputElement
  draft.value = element.value
  badInput.value = element.validity.badInput
}

function onFocusOut(event: FocusEvent) {
  if (!editing.value || saving.value || (event.currentTarget as HTMLElement).contains(event.relatedTarget as Node | null)) return
  void saveDraft(false)
}

function start() {
  if (type.value === 'single_select') menuOpen.value = true
  else void edit()
}
watch(() => editing.value || menuOpen.value || saving.value, (active) => {
  if (!active) props.onDone?.()
})
defineExpose({ start, saveDraft, clear: () => save(null, false) })

const currencySymbol = computed(() => props.field.currency
  ? new Intl.NumberFormat(locale.value, { style: 'currency', currency: props.field.currency, currencyDisplay: 'narrowSymbol' }).formatToParts(0).find(part => part.type === 'currency')?.value
  : '')

const editHint = computed(() => ['↵', t('cards.customFields.save'), 'Esc', t('cards.customFields.cancel')])
</script>

<template>
  <dt
    v-if="!cell"
    class="text-dimmed"
  >
    {{ field.name }}
  </dt>
  <component
    :is="cell ? 'div' : 'dd'"
    class="min-w-0"
  >
    <!-- Read-only: the plain value, a link for a URL, a disabled box for a checkbox -->
    <template v-if="readOnly">
      <label
        v-if="type === 'checkbox'"
        class="inline-flex min-h-[30px] items-center gap-2"
      >
        <input
          type="checkbox"
          disabled
          :checked="value === true"
          :aria-label="field.name"
          class="size-4 accent-primary"
        >
        {{ value === true ? $t('cards.customFields.yes') : $t('cards.customFields.no') }}
      </label>
      <a
        v-else-if="type === 'url' && hasValue"
        :href="String(value)"
        target="_blank"
        rel="noopener"
        class="break-all underline underline-offset-2"
      >{{ shown }}<UIcon
        name="i-tabler-external-link"
        class="ms-1 size-3 align-[-1px]"
      /></a>
      <span v-else>{{ hasValue ? shown : $t('cards.customFields.none') }}</span>
    </template>

    <!-- Checkbox: unchecking saves false, so it differs from never set -->
    <span
      v-else-if="type === 'checkbox'"
      class="inline-flex items-center gap-2"
    >
      <label class="tap-target inline-flex min-h-[30px] cursor-pointer items-center gap-2">
        <input
          type="checkbox"
          :checked="saving ? pending === true : value === true"
          :disabled="saving"
          :aria-label="field.name"
          class="peer size-4 accent-primary"
          @change="save(($event.target as HTMLInputElement).checked, false)"
        >
        <span>{{ (saving ? pending === true : value === true) ? $t('cards.customFields.yes') : $t('cards.customFields.no') }}</span>
        <span class="hidden items-center gap-1 text-[11px] text-dimmed peer-focus-visible:flex"><UKbd value="Space" /> {{ $t('cards.customFields.toggle') }}</span>
      </label>
      <UIcon
        v-if="saving"
        name="i-tabler-loader-2"
        class="size-3.5 animate-spin text-dimmed"
      />
      <span
        v-if="saving"
        class="sr-only"
        role="status"
      >{{ $t('cards.customFields.saving') }}</span>
    </span>

    <!-- Single select: pick an option or clear it -->
    <DropdownMenu.Root
      v-else-if="type === 'single_select'"
      v-model:open="menuOpen"
      :modal="false"
    >
      <span class="inline-flex max-w-full items-center gap-1.5">
        <DropdownMenu.Trigger
          ref="trigger"
          :disabled="saving"
          :aria-label="label"
          class="inline-flex h-11 max-w-full cursor-pointer items-center gap-1.5 rounded-lg px-2 text-[13px] hover:bg-elevated focus-visible:outline-2 focus-visible:outline-primary md:h-[30px]"
          :class="hasValue ? 'text-highlighted' : 'text-muted'"
        >
          <UIcon
            v-if="!hasValue"
            name="i-tabler-plus"
            class="size-3.5"
          />
          <span class="truncate">{{ saving && pending !== null ? display(pending) : hasValue ? shown : $t('cards.customFields.set', { name: lowerName }) }}</span>
          <UIcon
            v-if="hasValue"
            name="i-tabler-chevron-down"
            class="size-3 text-dimmed"
          />
        </DropdownMenu.Trigger>
        <UIcon
          v-if="saving"
          name="i-tabler-loader-2"
          class="size-3.5 animate-spin text-dimmed"
        />
        <span
          v-if="saving"
          class="sr-only"
          role="status"
        >{{ $t('cards.customFields.saving') }}</span>
      </span>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="start"
          :side-offset="6"
          :aria-label="field.name"
          class="z-50 w-[220px] rounded-lg border border-default bg-elevated p-1 shadow-md"
        >
          <DropdownMenu.RadioGroup :model-value="hasValue ? String(value) : ''">
            <DropdownMenu.RadioItem
              v-for="option in field.options"
              :key="option.id"
              :value="option.id"
              class="flex h-11 cursor-pointer items-center gap-1.5 rounded-md px-2 text-[13px] text-highlighted outline-none data-[highlighted]:bg-accented data-[state=checked]:bg-primary/10 md:h-8"
              @select="save(option.id, false)"
            >
              {{ option.name }}
              <DropdownMenu.ItemIndicator class="ms-auto flex">
                <UIcon
                  name="i-tabler-check"
                  class="size-4 text-primary"
                />
              </DropdownMenu.ItemIndicator>
            </DropdownMenu.RadioItem>
          </DropdownMenu.RadioGroup>
          <DropdownMenu.Item
            v-if="hasValue"
            class="flex h-11 cursor-pointer items-center gap-1.5 rounded-md px-2 text-[13px] text-muted outline-none data-[highlighted]:bg-accented md:h-8"
            @select="save(null, false)"
          >
            <UIcon
              name="i-tabler-x"
              class="size-3.5"
            />
            {{ $t('cards.customFields.clear', { name: lowerName }) }}
          </DropdownMenu.Item>
          <div class="mt-1 flex flex-wrap items-center gap-1 border-t border-default px-2 pt-2 pb-1 text-[11px] text-dimmed">
            <UKbd value="↑" /><UKbd value="↓" /> {{ $t('cards.customFields.move') }} <UKbd value="↵" /> {{ $t('cards.customFields.pick') }} <UKbd value="Esc" /> {{ $t('cards.customFields.close') }}
          </div>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>

    <!-- Saving: the new value, disabled -->
    <span
      v-else-if="saving"
      class="inline-flex h-[30px] items-center gap-1.5 px-2 text-[13px] text-muted"
    >
      <span
        aria-disabled="true"
        class="truncate"
      >{{ pending === null ? '' : display(pending) }}</span>
      <UIcon
        name="i-tabler-loader-2"
        class="size-3.5 animate-spin"
      />
      <span
        class="sr-only"
        role="status"
      >{{ $t('cards.customFields.saving') }}</span>
    </span>

    <!-- Editing: Enter or leaving the editor saves, Esc cancels -->
    <div
      v-else-if="editing"
      class="flex flex-col items-start gap-1.5"
      @focusout="onFocusOut"
      @keydown.esc.stop.prevent="cancel"
    >
      <div
        v-if="type === 'date'"
        class="flex items-center gap-1.5"
      >
        <input
          ref="input"
          type="date"
          :value="draft"
          :aria-label="field.name"
          :aria-invalid="invalid"
          :aria-describedby="invalid ? errorId : undefined"
          :class="inputClass"
          @input="onInput"
          @keydown.enter.stop.prevent="saveDraft()"
        >
        <UButton
          color="neutral"
          variant="ghost"
          size="xs"
          icon="i-tabler-x"
          data-inline-clear
          :aria-label="$t('cards.customFields.clear', { name: lowerName })"
          @mousedown.prevent
          @click="save(null)"
        >
          {{ $t('cards.customFields.clearShort') }}
        </UButton>
      </div>
      <span
        v-else-if="type === 'currency'"
        class="flex h-8 w-full items-center rounded-lg border bg-default text-[13px] focus-within:ring-3"
        :class="invalid ? 'border-error ring-error/10' : 'border-primary ring-primary/10'"
      >
        <span
          class="ps-2 pe-1 text-muted"
          aria-hidden="true"
        >{{ currencySymbol }}</span>
        <input
          ref="input"
          type="text"
          inputmode="decimal"
          :value="draft"
          :aria-label="$t('cards.customFields.currencyInput', { name: field.name, currency: field.currency })"
          :aria-invalid="invalid"
          :aria-describedby="invalid ? errorId : undefined"
          class="h-full min-w-0 flex-1 bg-transparent pe-2 text-highlighted outline-none"
          @input="onInput"
          @keydown.enter.stop.prevent="saveDraft()"
        >
      </span>
      <input
        v-else
        ref="input"
        :type="type === 'number' ? 'number' : type === 'url' ? 'url' : 'text'"
        :step="type === 'number' ? 'any' : undefined"
        :value="draft"
        :aria-label="field.name"
        :aria-invalid="invalid"
        :aria-describedby="invalid ? errorId : undefined"
        :class="inputClass"
        @input="onInput"
        @keydown.enter.stop.prevent="saveDraft()"
      >
      <p
        v-if="invalid"
        :id="errorId"
        role="alert"
        class="flex items-start gap-1 text-xs text-error"
      >
        <UIcon
          name="i-tabler-alert-square-filled"
          class="mt-0.5 size-[13px] shrink-0"
        />
        {{ $t(`cards.customFields.invalid.${type}`) }}
      </p>
      <span
        v-else
        class="flex flex-wrap items-center gap-1 text-[11px] text-dimmed"
        :class="cell && 'max-md:hidden'"
      ><UKbd :value="editHint[0]" /> {{ editHint[1] }} <UKbd :value="editHint[2]" /> {{ editHint[3] }}</span>
    </div>

    <!-- Filled or empty: a button that opens the editor -->
    <span
      v-else
      class="inline-flex max-w-full items-center gap-1"
    >
      <button
        ref="trigger"
        type="button"
        :aria-label="label"
        class="inline-flex h-11 max-w-full cursor-pointer items-center gap-1.5 rounded-lg px-2 text-[13px] hover:bg-elevated focus-visible:outline-2 focus-visible:outline-primary md:h-[30px]"
        :class="hasValue ? 'text-highlighted' : 'text-muted'"
        @click="edit"
      >
        <UIcon
          v-if="!hasValue"
          name="i-tabler-plus"
          class="size-3.5 shrink-0"
        />
        <UIcon
          v-else-if="type === 'date'"
          name="i-tabler-calendar"
          class="size-3.5 shrink-0 text-dimmed"
        />
        <span class="truncate">{{ hasValue ? shown : $t('cards.customFields.set', { name: lowerName }) }}</span>
      </button>
      <a
        v-if="type === 'url' && hasValue"
        :href="String(value)"
        target="_blank"
        rel="noopener"
        :aria-label="$t('cards.customFields.openLink', { name: field.name })"
        class="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-dimmed hover:bg-elevated"
      >
        <UIcon
          name="i-tabler-external-link"
          class="size-3.5"
        />
      </a>
    </span>
  </component>
</template>
