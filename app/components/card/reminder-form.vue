<script setup lang="ts">
import { REMINDER_MAX_OFFSET_DAYS, REMINDER_NOTE_MAX_LENGTH, REMINDER_RECURRENCES, type ReminderRecurrence } from '#shared/constants/card'
import type { ReminderResponse } from '#shared/contracts/card-reminder'

// Adds a reminder, or changes the one given. A date and time are read on the wall clock of the viewer's zone.
const props = defineProps<{
  endpoint: string
  reminder?: ReminderResponse
  fields: { id: string, name: string, archived: boolean }[]
  phone: boolean
}>()
const emit = defineEmits<{ saved: [], cancel: [] }>()
const { t } = useI18n()
const timeZone = useTimeZone()

const current = props.reminder
const before = current?.at && !current.relative
  ? toWallTime(current.at, timeZone.value)
  : { date: toWallTime(new Date(Date.now() + 86_400_000).toISOString(), timeZone.value).date, time: current?.relative?.time ?? '09:00' }

const kind = ref<'date' | 'relative'>(current?.relative ? 'relative' : 'date')
const date = ref(before.date)
const time = ref(before.time)
const days = ref(Math.abs(current?.relative?.days ?? 1))
const direction = ref<'before' | 'after'>((current?.relative?.days ?? -1) > 0 ? 'after' : 'before')
const fieldId = ref(current?.relative?.fieldId ?? '')
const recurrence = ref<ReminderRecurrence | ''>(current?.recurrence ?? '')
const note = ref(current?.note ?? '')
const saving = ref(false)
const failure = ref('')
const first = useTemplateRef('first')

// The field it already follows stays on offer after it is archived.
const options = computed(() => props.fields.filter(field => !field.archived || field.id === current?.relative?.fieldId))

onMounted(() => nextTick(() => first.value?.focus()))

async function submit() {
  if (saving.value) return
  saving.value = true
  failure.value = ''
  const schedule = kind.value === 'relative'
    ? { relative: { fieldId: fieldId.value || null, days: direction.value === 'before' ? -days.value : days.value, time: time.value } }
    // An untouched date and time are left out: sending them would round a time set over the API to the minute.
    : current?.at && !current.relative && date.value === before.date && time.value === before.time
      ? { recurrence: recurrence.value || null }
      : { at: toInstant(date.value, time.value, timeZone.value), recurrence: recurrence.value || null }
  const body = { ...schedule, timeZone: timeZone.value, note: note.value }
  try {
    if (current) await $fetch(`${props.endpoint}/${current.id}`, { method: 'PATCH', body })
    else await postOnce(props.endpoint, body)
    emit('saved')
  } catch (cause) {
    failure.value = (cause as { data?: { error?: { message?: string } } }).data?.error?.message || t('cards.reminders.failed')
  } finally {
    saving.value = false
  }
}

const control = 'h-11 w-full min-w-0 rounded-[10px] border border-default bg-default px-3 text-base text-highlighted outline-none focus:border-primary focus:ring-[3px] focus:ring-primary/15 md:h-[34px] md:rounded-lg md:px-2.5 md:text-[13px]'
const label = 'flex min-w-0 flex-col gap-1 text-xs text-dimmed'
</script>

<template>
  <form
    class="flex flex-col gap-3 p-4"
    data-reminder-form
    @submit.prevent="submit"
    @keydown.esc.stop.prevent="emit('cancel')"
  >
    <div
      role="group"
      :aria-label="t('cards.reminders.kind')"
      class="flex gap-0.5 self-start rounded-lg border border-default bg-muted p-0.5 max-md:self-stretch"
    >
      <button
        v-for="option in (['date', 'relative'] as const)"
        :key="option"
        :ref="option === kind ? 'first' : undefined"
        type="button"
        :aria-pressed="kind === option"
        class="h-10 cursor-pointer rounded-md px-3 text-[13px] font-medium focus-visible:outline-2 focus-visible:outline-primary max-md:flex-1 md:h-7"
        :class="kind === option ? 'bg-accented text-highlighted ring ring-default' : 'text-muted'"
        @click="kind = option"
      >
        {{ t(option === 'date' ? 'cards.reminders.onDate' : 'cards.reminders.relative') }}
      </button>
    </div>

    <div class="grid grid-cols-2 gap-2 md:flex md:flex-wrap md:*:flex-[1_1_120px]">
      <template v-if="kind === 'date'">
        <label :class="label">
          {{ t('cards.reminders.date') }}
          <input
            v-model="date"
            type="date"
            required
            min="2000-01-01"
            max="2199-12-31"
            :class="control"
          >
        </label>
      </template>
      <template v-else>
        <label :class="[label, 'md:flex-[0_1_80px]!']">
          {{ t('cards.reminders.days') }}
          <input
            v-model.number="days"
            type="number"
            required
            min="0"
            :max="REMINDER_MAX_OFFSET_DAYS"
            :class="control"
          >
        </label>
        <label :class="[label, 'md:flex-[0_1_100px]!']">
          {{ t('cards.reminders.direction') }}
          <select
            v-model="direction"
            :class="control"
          >
            <option value="before">{{ t('cards.reminders.beforeOption') }}</option>
            <option value="after">{{ t('cards.reminders.afterOption') }}</option>
          </select>
        </label>
        <label :class="label">
          {{ t('cards.reminders.dateField') }}
          <select
            v-model="fieldId"
            :class="control"
          >
            <option value="">{{ t('cards.reminders.dueDateOption') }}</option>
            <option
              v-for="field in options"
              :key="field.id"
              :value="field.id"
            >{{ field.name }}</option>
          </select>
        </label>
      </template>
      <label :class="label">
        {{ t('cards.reminders.time') }}
        <input
          v-model="time"
          type="time"
          required
          :class="control"
        >
      </label>
      <label
        v-if="kind === 'date'"
        :class="label"
      >
        {{ t('cards.reminders.repeat') }}
        <select
          v-model="recurrence"
          :class="control"
        >
          <option value="">{{ t('cards.reminders.recurrence.never') }}</option>
          <option
            v-for="value in REMINDER_RECURRENCES"
            :key="value"
            :value="value"
          >{{ t(`cards.reminders.recurrence.${value}`) }}</option>
        </select>
      </label>
    </div>

    <label :class="label">
      {{ t('cards.reminders.note') }}
      <input
        v-model="note"
        type="text"
        :maxlength="REMINDER_NOTE_MAX_LENGTH"
        :placeholder="t('cards.reminders.notePlaceholder')"
        :class="control"
      >
    </label>

    <p
      v-if="failure"
      role="alert"
      class="text-xs text-error"
    >
      {{ failure }}
    </p>

    <div class="flex justify-end gap-2">
      <UButton
        color="neutral"
        variant="ghost"
        class="max-md:h-12 max-md:flex-1 max-md:justify-center max-md:rounded-xl"
        @click="emit('cancel')"
      >
        {{ t('cards.reminders.cancel') }}
        <UKbd
          v-if="!phone"
          value="escape"
          aria-hidden="true"
        />
      </UButton>
      <UButton
        type="submit"
        class="max-md:h-12 max-md:flex-1 max-md:justify-center max-md:rounded-xl"
        :loading="saving"
      >
        {{ t('cards.reminders.save') }}
        <UKbd
          v-if="!phone"
          value="enter"
          variant="onPrimary"
          aria-hidden="true"
        />
      </UButton>
    </div>
  </form>
</template>
