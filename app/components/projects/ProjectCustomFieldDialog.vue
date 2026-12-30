<script setup lang="ts">
import { CUSTOM_FIELD_MAX_OPTIONS, CUSTOM_FIELD_NAME_MAX_LENGTH, CUSTOM_FIELD_OPTION_NAME_MAX_LENGTH, CUSTOM_FIELD_RANGE_TYPES, CUSTOM_FIELD_TYPES, type CustomFieldRangeType, type CustomFieldType } from '#shared/constants/project'
import { customFieldNameSchema, customFieldOptionNameSchema, type CustomFieldResponse } from '#shared/contracts/custom-field'

// `field` set edits that field; left out creates one. `fields` are all of the project's, archived ones too, for names.
const props = defineProps<{ projectId: string, field?: CustomFieldResponse, fields: CustomFieldResponse[], mobile: boolean }>()
const open = defineModel<boolean>('open', { required: true })
const emit = defineEmits<{ saved: [] }>()
const { t, locale } = useI18n()
const toast = useToast()
const base = `/api/v1/projects/${props.projectId}/custom-fields`
const Drawer = resolveComponent('UDrawer')
const Modal = resolveComponent('UModal')

const currencies = computed(() => currencyChoices(locale.value))
const title = computed(() => props.field ? t('projects.customFields.editTitle', { name: props.field.name }) : t('projects.customFields.createTitle'))

// Options carry a local key, so new ones can be reordered before they have an id.
interface DraftOption { key: string, id?: string, name: string }
let nextKey = 0
const name = ref('')
const type = ref<CustomFieldType>('text')
const currency = ref('EUR')
const rangeOf = ref<CustomFieldRangeType>('date')
const hasCurrency = computed(() => type.value === 'currency' || (type.value === 'range' && rangeOf.value === 'currency'))
const options = ref<DraftOption[]>([])
const newOption = ref('')
const nameError = ref<string>()
const optionsError = ref<string>()
const newOptionError = ref<string>()
const pending = ref(false)

// Every opening starts from the field, or from a blank text field.
watch(open, (value) => {
  if (!value) return
  name.value = props.field?.name ?? ''
  type.value = props.field?.type ?? 'text'
  currency.value = props.field?.currency ?? 'EUR'
  rangeOf.value = props.field?.rangeOf ?? 'date'
  options.value = props.field?.options.map(option => ({ key: `o${nextKey++}`, id: option.id, name: option.name })) ?? []
  newOption.value = ''
  nameError.value = optionsError.value = newOptionError.value = undefined
}, { immediate: true })

const takenBy = (value: string) => props.fields.find(other => other.id !== props.field?.id && other.name.toLowerCase() === value.trim().toLowerCase())
function checkName() {
  if (!customFieldNameSchema.safeParse(name.value).success) {
    return t(name.value.trim() ? 'projects.customFields.nameTooLong' : 'projects.customFields.nameRequired')
  }
  const taken = takenBy(name.value)
  return taken ? t('projects.customFields.nameTaken', { name: taken.name }) : undefined
}

function optionTaken(value: string, except?: string) {
  return options.value.find(option => option.key !== except && option.name.trim().toLowerCase() === value.trim().toLowerCase())
}
function checkOptions() {
  if (!options.value.length) return t('projects.customFields.optionsRequired')
  if (options.value.length > CUSTOM_FIELD_MAX_OPTIONS) return t('projects.customFields.optionsTooMany')
  if (options.value.some(option => !customFieldOptionNameSchema.safeParse(option.name).success)) return t('projects.customFields.optionBlank')
  const duplicate = options.value.find(option => optionTaken(option.name, option.key))
  return duplicate ? t('projects.customFields.optionTaken', { name: duplicate.name.trim() }) : undefined
}

async function addOption() {
  const value = newOption.value.trim()
  if (!value) return
  const taken = optionTaken(value)
  if (taken) {
    newOptionError.value = t('projects.customFields.optionTaken', { name: taken.name.trim() })
    return
  }
  if (options.value.length >= CUSTOM_FIELD_MAX_OPTIONS) {
    newOptionError.value = t('projects.customFields.optionsTooMany')
    return
  }
  options.value.push({ key: `o${nextKey++}`, name: value })
  newOption.value = ''
  optionsError.value = undefined
}

async function removeOption(option: DraftOption) {
  const index = options.value.indexOf(option)
  options.value.splice(index, 1)
  // Focus stays in the list: on the next option's remove button, or on the add field.
  await nextTick()
  const buttons = document.querySelectorAll<HTMLElement>('[data-field-option-remove]')
  ;(buttons[Math.min(index, buttons.length - 1)] ?? document.querySelector<HTMLElement>('[data-field-new-option]'))?.focus()
}

// Reordering options happens in the draft; Save sends the order.
const optionOrder = computed({
  get: () => options.value.map(option => option.key),
  set: keys => options.value = keys.map(key => options.value.find(option => option.key === key)!)
})
const reorder = useReorder(optionOrder, {
  focusGrip: key => document.querySelector<HTMLElement>(`[data-field-option="${key}"] [data-field-option-grip]`)?.focus(),
  drop: () => {}
})

const optionsBody = () => options.value.map(option => option.id ? { id: option.id, name: option.name.trim() } : { name: option.name.trim() })
function changes(field: CustomFieldResponse) {
  const body: Record<string, unknown> = {}
  if (name.value.trim() !== field.name) body.name = name.value
  if (field.currency && currency.value !== field.currency) body.currency = currency.value
  if (field.type === 'single_select' && JSON.stringify(optionsBody()) !== JSON.stringify(field.options.map(({ id, name }) => ({ id, name })))) {
    body.options = optionsBody()
  }
  return body
}

async function submit() {
  if (pending.value) return
  nameError.value = checkName()
  optionsError.value = type.value === 'single_select' ? checkOptions() : undefined
  if (nameError.value || optionsError.value) return
  let body: Record<string, unknown>
  if (props.field) {
    body = changes(props.field)
    if (!Object.keys(body).length) {
      open.value = false
      return
    }
  } else {
    body = { name: name.value, type: type.value }
    if (type.value === 'range') body.rangeOf = rangeOf.value
    if (hasCurrency.value) body.currency = currency.value
    if (type.value === 'single_select') body.options = optionsBody()
  }
  pending.value = true
  try {
    await $fetch(props.field ? `${base}/${props.field.id}` : base, { method: props.field ? 'PATCH' : 'POST', body })
    open.value = false
    emit('saved')
  } catch (error) {
    const status = (error as { statusCode?: number })?.statusCode
    if (status === 409) nameError.value = t('projects.customFields.nameTaken', { name: name.value.trim() })
    else toast.add({ title: t('projects.customFields.error'), description: (status === 400 && (error as { data?: { error?: { message?: string } } }).data?.error?.message) || t('projects.customFields.errorDescription'), color: 'error' })
  } finally {
    pending.value = false
  }
}

const shown = computed({
  get: () => open.value,
  set: (value) => {
    if (!value && pending.value) return
    open.value = value
  }
})
</script>

<template>
  <component
    :is="mobile ? Drawer : Modal"
    v-model:open="shown"
    :title="title"
    :description="title"
    :ui="mobile ? { content: 'rounded-t-[18px] bg-elevated max-h-[92dvh]', description: 'sr-only' } : { description: 'sr-only', content: 'max-w-[560px]' }"
  >
    <template #body>
      <form
        class="flex flex-col gap-5"
        novalidate
        data-field-dialog
        @submit.prevent="submit"
      >
        <div class="flex flex-col gap-1.5">
          <label
            for="field-name"
            class="text-[13px] font-medium"
          >{{ $t('projects.customFields.name') }}</label>
          <input
            id="field-name"
            v-model="name"
            :maxlength="CUSTOM_FIELD_NAME_MAX_LENGTH"
            autocomplete="off"
            :aria-invalid="!!nameError"
            aria-describedby="field-name-error"
            class="h-[38px] rounded-lg border border-default bg-default px-2.5 text-sm text-highlighted aria-invalid:border-error"
            data-field-name
            @input="nameError = undefined"
          >
          <span
            id="field-name-error"
            role="alert"
            class="flex items-center gap-1.5 text-xs text-error empty:hidden"
            data-field-name-error
          >{{ nameError }}</span>
        </div>

        <fieldset
          v-if="!field"
          class="flex flex-col gap-2"
        >
          <legend class="mb-2 p-0 text-[13px] font-medium">
            {{ $t('projects.customFields.typeLegend') }}
          </legend>
          <div class="grid grid-cols-2 gap-2 max-sm:grid-cols-1">
            <label
              v-for="value in CUSTOM_FIELD_TYPES"
              :key="value"
              class="flex cursor-pointer items-center gap-2.5 rounded-lg border border-default bg-default px-3 py-2 has-checked:border-primary has-checked:bg-primary/10 has-focus-visible:outline-2 has-focus-visible:outline-primary"
              :data-field-type="value"
            >
              <input
                v-model="type"
                type="radio"
                name="field-type"
                :value="value"
                class="sr-only"
                @change="optionsError = undefined"
              >
              <UIcon
                :name="CUSTOM_FIELD_TYPE_ICONS[value]"
                class="size-4 shrink-0 text-muted"
              />
              <span class="flex flex-col">
                <b class="text-[13px] font-semibold">{{ $t(`projects.customFields.types.${value}`) }}</b>
                <span class="text-xs text-dimmed max-sm:hidden">{{ $t(`projects.customFields.typeHints.${value}`) }}</span>
              </span>
            </label>
          </div>
          <span class="text-xs text-dimmed">{{ $t('projects.customFields.typeFixedLater') }}</span>
        </fieldset>
        <div
          v-else
          class="flex flex-col gap-1.5"
        >
          <span class="text-[13px] font-medium">{{ $t('projects.customFields.type') }}</span>
          <span
            class="flex items-center gap-2 text-sm text-muted"
            data-field-type-fixed
          >
            <UIcon
              :name="CUSTOM_FIELD_TYPE_ICONS[field.type]"
              class="size-4"
            />
            {{ $t(`projects.customFields.types.${field.type}`) }}{{ field.rangeOf ? ` · ${$t(`projects.customFields.types.${field.rangeOf}`)}` : '' }}
            <UIcon
              name="i-tabler-lock"
              class="size-3.5 text-dimmed"
            />
          </span>
          <span class="text-xs text-dimmed">{{ $t('projects.customFields.typeFixed') }}</span>
        </div>

        <fieldset
          v-if="!field && type === 'range'"
          class="flex flex-col gap-2"
        >
          <legend class="mb-2 p-0 text-[13px] font-medium">
            {{ $t('projects.customFields.rangeOfLegend') }}
          </legend>
          <div class="grid grid-cols-3 gap-2">
            <label
              v-for="value in CUSTOM_FIELD_RANGE_TYPES"
              :key="value"
              class="flex cursor-pointer items-center gap-2 rounded-lg border border-default bg-default px-3 py-2 has-checked:border-primary has-checked:bg-primary/10 has-focus-visible:outline-2 has-focus-visible:outline-primary"
              :data-field-range-of="value"
            >
              <input
                v-model="rangeOf"
                type="radio"
                name="field-range-of"
                :value="value"
                class="sr-only"
              >
              <UIcon
                :name="CUSTOM_FIELD_TYPE_ICONS[value]"
                class="size-4 shrink-0 text-muted"
              />
              <b class="truncate text-[13px] font-semibold">{{ $t(`projects.customFields.types.${value}`) }}</b>
            </label>
          </div>
        </fieldset>

        <div
          v-if="hasCurrency"
          class="flex flex-col gap-1.5"
        >
          <label
            for="field-currency"
            class="text-[13px] font-medium"
          >{{ $t('projects.customFields.currency') }}</label>
          <USelectMenu
            id="field-currency"
            v-model="currency"
            :items="currencies"
            value-key="value"
            :search-input="{ placeholder: $t('projects.customFields.currencySearch') }"
            class="w-full"
            data-field-currency
          />
          <span class="text-xs text-dimmed">{{ $t('projects.customFields.currencyHint') }}</span>
        </div>

        <div
          v-if="type === 'single_select'"
          class="flex flex-col gap-1.5"
        >
          <span
            id="field-options-label"
            class="text-[13px] font-medium"
          >{{ $t('projects.customFields.options') }}</span>
          <span
            id="field-options-help"
            class="text-xs text-dimmed"
          >{{ $t('projects.customFields.optionsHint') }}</span>
          <ul
            aria-labelledby="field-options-label"
            class="flex flex-col gap-1.5"
            data-field-options
          >
            <li
              v-if="!options.length"
              class="rounded-lg border border-dashed border-default px-3 py-2 text-xs text-dimmed"
            >
              {{ $t('projects.customFields.noOptions') }}
            </li>
            <li
              v-for="(option, index) in options"
              :key="option.key"
              class="flex items-center gap-1.5 rounded-lg"
              :class="{ 'bg-elevated': reorder.dragging.value === option.key || reorder.lifted.value?.id === option.key }"
              :data-field-option="option.key"
              :draggable="reorder.dragging.value === option.key || undefined"
              @dragstart="reorder.dragStart($event, option.key)"
              @dragend="reorder.dragEnd"
              @dragover="reorder.dragOver($event, option.key)"
              @drop.prevent
            >
              <button
                type="button"
                class="grid size-7 shrink-0 cursor-grab place-items-center rounded-md text-dimmed hover:bg-elevated focus-visible:outline-2 focus-visible:outline-primary"
                :aria-label="$t('projects.customFields.reorderOption', { name: option.name })"
                aria-describedby="field-options-help"
                :aria-pressed="reorder.lifted.value?.id === option.key"
                data-field-option-grip
                @mousedown="reorder.dragging.value = option.key"
                @keydown="reorder.handleKey($event, option.key)"
                @blur="reorder.cancelLift"
              >
                <UIcon
                  name="i-tabler-grip-vertical"
                  class="size-4"
                />
              </button>
              <input
                v-model="option.name"
                :maxlength="CUSTOM_FIELD_OPTION_NAME_MAX_LENGTH"
                autocomplete="off"
                :aria-label="$t('projects.customFields.optionLabel', { position: index + 1, total: options.length })"
                class="h-8 min-w-0 flex-1 rounded-lg border border-default bg-default px-2.5 text-sm text-highlighted"
                data-field-option-name
                @input="optionsError = undefined"
                @keydown.enter.prevent
              >
              <UButton
                icon="i-tabler-x"
                color="neutral"
                variant="ghost"
                size="sm"
                :aria-label="$t('projects.customFields.removeOption', { name: option.name })"
                data-field-option-remove
                @click="removeOption(option)"
              />
            </li>
          </ul>
          <span class="flex items-center gap-2">
            <input
              v-model="newOption"
              :maxlength="CUSTOM_FIELD_OPTION_NAME_MAX_LENGTH"
              autocomplete="off"
              :placeholder="$t('projects.customFields.newOptionPlaceholder')"
              :aria-label="$t('projects.customFields.newOption')"
              :aria-invalid="!!(newOptionError || optionsError)"
              aria-describedby="field-options-error"
              class="h-8 min-w-0 flex-1 rounded-lg border border-default bg-default px-2.5 text-sm text-highlighted aria-invalid:border-error"
              data-field-new-option
              @input="newOptionError = undefined"
              @keydown.enter.prevent="addOption"
            >
            <UButton
              icon="i-tabler-plus"
              color="neutral"
              variant="outline"
              size="sm"
              data-field-add-option
              @click="addOption"
            >
              {{ $t('projects.customFields.addOption') }}
              <UKbd value="↵" />
            </UButton>
          </span>
          <p
            id="field-options-error"
            role="alert"
            class="text-xs text-error empty:hidden"
            data-field-options-error
          >
            {{ newOptionError ?? optionsError }}
          </p>
          <span
            v-if="field"
            class="text-xs text-dimmed"
          >{{ $t('projects.customFields.removeHint') }}</span>
        </div>

        <div class="flex justify-end gap-2">
          <UButton
            color="neutral"
            variant="ghost"
            :disabled="pending"
            @click="open = false"
          >
            {{ $t('projects.customFields.cancel') }}
            <UKbd
              value="Esc"
              class="max-sm:hidden"
            />
          </UButton>
          <UButton
            type="submit"
            :loading="pending"
            data-field-submit
          >
            {{ field ? $t('projects.customFields.save') : $t('projects.customFields.create') }}
            <UKbd
              value="↵"
              variant="onPrimary"
              class="max-sm:hidden"
            />
          </UButton>
        </div>
      </form>
    </template>
  </component>
</template>
