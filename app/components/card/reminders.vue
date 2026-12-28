<script setup lang="ts">
import type { CardDetailResponse } from '#shared/contracts/card'
import type { ReminderResponse } from '#shared/contracts/card-reminder'
import type { CustomFieldListResponse } from '#shared/contracts/custom-field'
import { useProjectStore } from '~/stores/project'

// The card's reminders, soonest first. A table on a wide page; a list on a phone and in the side panel.
const props = defineProps<{ card: CardDetailResponse, readOnly: boolean, panel?: boolean }>()
const { t, locale } = useI18n()
const timeZone = useTimeZone()
const store = useProjectStore()
const phone = useIsPhone()
const compact = computed(() => props.panel || phone.value)
const headingId = useId()

const endpoint = `/api/v1/cards/${props.card.key}/reminders`
// Client only, like the other sections of the panel. A card change can move a reminder that follows a date.
const { data, error, refresh } = useLazyFetch<ReminderResponse[]>(endpoint, { server: false, watch: [() => store.liveVersion, () => store.activityVersion] })
// Only issues have custom fields.
const { data: customFields } = useLazyFetch<CustomFieldListResponse>(`/api/v1/projects/${props.card.project.id}/custom-fields`, {
  query: { archived: 'true' }, server: false, immediate: props.card.type === 'issue'
})
const fields = computed(() => (customFields.value?.items ?? []).filter(field => field.type === 'date'))

// Keeps Overdue and the snooze choices true while the card stays open.
const now = ref(new Date())
let tick: ReturnType<typeof setInterval> | undefined
onMounted(() => (tick = setInterval(() => (now.value = new Date()), 30_000)))
onBeforeUnmount(() => clearInterval(tick))

function when(at: string) {
  if (dayKey(at, timeZone.value) === dayKey(now.value.toISOString(), timeZone.value)) return t('cards.reminders.today', { time: formatTime(at, locale.value, timeZone.value) })
  const thisYear = dayKey(at, timeZone.value).slice(0, 4) === dayKey(now.value.toISOString(), timeZone.value).slice(0, 4)
  return new Intl.DateTimeFormat(locale.value, {
    weekday: 'short', day: 'numeric', month: 'short', year: thisYear ? undefined : 'numeric', hour: '2-digit', minute: '2-digit', timeZone: timeZone.value
  }).format(new Date(at))
}

function rule({ relative, at }: ReminderResponse) {
  if (!relative) return
  const field = relative.fieldId ? fields.value.find(item => item.id === relative.fieldId) : undefined
  const date = relative.fieldId ? field?.name ?? t('cards.reminders.archivedField') : t('cards.reminders.dueDate')
  const text = relative.days === 0
    ? t('cards.reminders.onDay', { date })
    : t(relative.days < 0 ? 'cards.reminders.before' : 'cards.reminders.after', { date, count: Math.abs(relative.days) }, Math.abs(relative.days))
  if (at) return text
  return t(field?.archived ? 'cards.reminders.fieldArchived' : 'cards.reminders.fieldEmpty', { rule: text })
}

const items = computed(() => (data.value ?? []).map(reminder => ({
  reminder,
  when: reminder.at ? when(reminder.at) : t('cards.reminders.waiting'),
  flag: !reminder.at ? 'lapsed' : new Date(reminder.at) < now.value ? 'overdue' : undefined,
  rule: rule(reminder),
  repeats: t(`cards.reminders.recurrence.${reminder.recurrence ?? 'never'}`),
  // What the buttons of this row are about.
  name: reminder.note ?? rule(reminder) ?? (reminder.at ? when(reminder.at) : t('cards.reminders.waiting'))
})))

const who = computed(() => props.card.assignees?.length
  ? t('cards.reminders.shared', { names: props.card.assignees.map(person => person.name).join(', ') })
  : t('cards.reminders.creator'))

// One form at a time: 'new' adds, an id changes that reminder.
const editing = ref<string>()
// The row whose own snooze date and time is being picked.
const picking = ref<string>()
const pickDate = ref('')
const pickTime = ref('09:00')
const busy = ref(false)
const failure = ref('')
const addButton = useTemplateRef('addButton')

function open(id: string) {
  editing.value = id
  picking.value = undefined
  failure.value = ''
}

function close() {
  editing.value = undefined
  void nextTick(() => addButton.value?.focus())
}

// The fetch watches this, and so does the card's timeline.
function changed() {
  store.activityVersion++
}

function saved() {
  close()
  changed()
}

async function send(url: string, method: 'POST' | 'DELETE', body?: object) {
  if (busy.value) return false
  busy.value = true
  failure.value = ''
  try {
    await $fetch(url, { method, body })
    changed()
    return true
  } catch (cause) {
    failure.value = (cause as { data?: { error?: { message?: string } } }).data?.error?.message || t('cards.reminders.failed')
    // Someone else moved or removed it: show where it stands now.
    await refresh()
    return false
  } finally {
    busy.value = false
  }
}

const complete = ({ id, at }: ReminderResponse) => send(`${endpoint}/${id}/complete`, 'POST', { at })

async function snooze(id: string, until: string) {
  if (await send(`${endpoint}/${id}/snooze`, 'POST', { until })) picking.value = undefined
}

function pick(id: string) {
  picking.value = id
  editing.value = undefined
  failure.value = ''
  pickDate.value = toWallTime(new Date(now.value.getTime() + 86_400_000).toISOString(), timeZone.value).date
  pickTime.value = '09:00'
}

function snoozeItems(id: string) {
  return [
    ...snoozePresets(now.value, timeZone.value).map(preset => ({
      label: t(`cards.reminders.snoozeMenu.${preset.key}`),
      hint: new Intl.DateTimeFormat(locale.value, {
        weekday: preset.key === 'laterToday' ? undefined : 'short', hour: '2-digit', minute: '2-digit', timeZone: timeZone.value
      }).format(preset.at),
      onSelect: () => snooze(id, preset.at.toISOString())
    })),
    { label: t('cards.reminders.snoozeMenu.pick'), hint: '', onSelect: () => pick(id) }
  ]
}

const removing = ref<{ id: string, name: string }>()
const removeOpen = ref(false)

function askRemove(id: string, name: string) {
  removing.value = { id, name }
  removeOpen.value = true
}

async function remove() {
  if (!removing.value) return
  if (await send(`${endpoint}/${removing.value.id}`, 'DELETE')) removeOpen.value = false
}

const moreItems = (id: string, name: string) => [
  { label: t('cards.reminders.editItem'), icon: 'i-tabler-pencil', onSelect: () => open(id) },
  { label: t('cards.reminders.deleteItem'), icon: 'i-tabler-trash', color: 'error' as const, onSelect: () => askRemove(id, name) }
]

const columns = 'grid grid-cols-[minmax(0,13rem)_minmax(0,1fr)_4.5rem_146px] items-center gap-3 px-4'
// The row's buttons, as the mockup colours them: Done in the Done fill, Snooze tinted, the rest outlined.
const square = 'size-8 justify-center rounded-lg p-0'
const doneFill = 'bg-done text-on-done ring-done hover:bg-done/90 active:bg-done/90 disabled:bg-done aria-disabled:bg-done'
const snoozeFill = 'bg-primary/15 text-primary ring-transparent hover:bg-primary/25 active:bg-primary/25 disabled:bg-primary/15'
</script>

<template>
  <section
    class="flex min-w-0 flex-col gap-2 md:gap-2.5"
    :aria-labelledby="headingId"
    data-card-reminders
  >
    <div class="flex items-center justify-between">
      <h2
        :id="headingId"
        class="text-xs/[18px] font-semibold tracking-[0.06em] text-dimmed uppercase"
      >
        {{ t('cards.reminders.heading') }}
      </h2>
      <button
        v-if="!readOnly"
        ref="addButton"
        type="button"
        class="inline-flex h-11 cursor-pointer items-center gap-1.5 rounded-[10px] border bg-elevated px-3 text-[13px] font-medium text-highlighted focus-visible:outline-2 focus-visible:outline-primary md:h-[30px] md:rounded-lg"
        :class="editing === 'new' ? 'border-primary' : 'border-default hover:border-accented'"
        :aria-expanded="editing === 'new'"
        @click="editing === 'new' ? close() : open('new')"
      >
        <UIcon
          name="i-tabler-plus"
          class="size-3.5"
          aria-hidden="true"
        />
        {{ t('cards.reminders.add') }}
      </button>
    </div>
    <span
      v-if="!readOnly || items.length"
      class="text-xs text-dimmed"
    >{{ who }}</span>

    <div
      v-if="data"
      class="divide-y divide-default rounded-xl border border-default bg-elevated"
    >
      <div
        v-if="items.length"
        :role="compact ? 'list' : 'table'"
        :aria-label="t('cards.reminders.heading')"
        class="divide-y divide-default"
      >
        <div
          v-if="!compact"
          role="row"
          :class="columns"
          class="py-2 text-xs font-semibold text-dimmed"
        >
          <span role="columnheader">{{ t('cards.reminders.when') }}</span>
          <span role="columnheader">{{ t('cards.reminders.reminder') }}</span>
          <span role="columnheader">{{ t('cards.reminders.repeats') }}</span>
          <span role="columnheader"><span class="sr-only">{{ t('cards.reminders.actions') }}</span></span>
        </div>
        <div
          v-for="item in items"
          :key="item.reminder.id"
          :role="compact ? 'listitem' : undefined"
          data-reminder
        >
          <CardReminderForm
            v-if="editing === item.reminder.id"
            :endpoint="endpoint"
            :reminder="item.reminder"
            :fields="fields"
            :phone="phone"
            @saved="saved"
            @cancel="close"
          />
          <div
            v-else-if="!compact"
            role="row"
            :class="columns"
            class="min-h-14 py-3 text-[13px]"
          >
            <span
              role="cell"
              class="flex min-w-0 flex-col"
            >
              <span class="font-semibold text-highlighted">{{ item.when }}</span>
              <span
                v-if="item.flag"
                class="text-xs"
                :class="item.flag === 'overdue' ? 'text-error' : 'text-warning'"
              >{{ t(`cards.reminders.${item.flag}`) }}</span>
              <span
                v-if="item.rule && item.reminder.at"
                class="text-xs text-dimmed"
              >{{ item.rule }}</span>
            </span>
            <span
              role="cell"
              class="flex min-w-0 flex-col wrap-anywhere"
            >
              <span
                v-if="item.reminder.note"
                class="text-highlighted"
              >{{ item.reminder.note }}</span>
              <span
                v-if="item.rule && !item.reminder.at"
                class="text-xs text-muted"
              >{{ item.rule }}</span>
            </span>
            <span
              role="cell"
              class="text-muted"
            >{{ item.repeats }}</span>
            <span
              role="cell"
              class="flex justify-end gap-1.5"
            >
              <template v-if="!readOnly">
                <template v-if="item.reminder.at">
                  <UButton
                    color="neutral"
                    variant="outline"
                    icon="i-tabler-check"
                    :class="[square, doneFill]"
                    :aria-label="t('cards.reminders.complete', { name: item.name })"
                    :title="t('cards.reminders.complete', { name: item.name })"
                    :disabled="busy"
                    @click="complete(item.reminder)"
                  />
                  <UDropdownMenu :items="snoozeItems(item.reminder.id)">
                    <UButton
                      color="neutral"
                      variant="outline"
                      icon="i-tabler-clock"
                      :class="[square, snoozeFill]"
                      :aria-label="t('cards.reminders.snoozeName', { name: item.name })"
                      :title="t('cards.reminders.snoozeName', { name: item.name })"
                      :disabled="busy"
                    />
                    <template #item-trailing="{ item: choice }">
                      <span class="text-xs text-dimmed">{{ choice.hint }}</span>
                    </template>
                  </UDropdownMenu>
                </template>
                <UButton
                  color="neutral"
                  variant="outline"
                  icon="i-tabler-pencil"
                  :class="square"
                  :aria-label="t('cards.reminders.edit', { name: item.name })"
                  :title="t('cards.reminders.edit', { name: item.name })"
                  @click="open(item.reminder.id)"
                />
                <UButton
                  color="neutral"
                  variant="outline"
                  icon="i-tabler-trash"
                  :class="[square, 'text-error']"
                  :aria-label="t('cards.reminders.delete', { name: item.name })"
                  :title="t('cards.reminders.delete', { name: item.name })"
                  @click="askRemove(item.reminder.id, item.name)"
                />
              </template>
            </span>
          </div>
          <div
            v-else
            class="grid grid-cols-[18px_minmax(0,1fr)_auto] items-start gap-2.5 py-3.5 ps-3.5 pe-3"
          >
            <UIcon
              name="i-tabler-bell"
              class="mt-px size-[18px]"
              :class="item.flag ? 'text-error' : 'text-dimmed'"
              aria-hidden="true"
            />
            <div class="flex min-w-0 flex-col gap-0.5">
              <span class="text-sm font-semibold text-highlighted">{{ item.when }}</span>
              <span class="text-xs wrap-anywhere text-muted">
                <span
                  v-if="item.flag"
                  class="font-semibold"
                  :class="item.flag === 'overdue' ? 'text-error' : 'text-warning'"
                >{{ t(`cards.reminders.${item.flag}`) }} · </span>
                {{ [item.reminder.recurrence ? item.repeats : '', item.rule, item.reminder.note].filter(Boolean).join(' · ') }}
              </span>
            </div>
            <UDropdownMenu
              v-if="!readOnly"
              :items="moreItems(item.reminder.id, item.name)"
            >
              <UButton
                color="neutral"
                variant="ghost"
                icon="i-tabler-dots"
                class="-mt-2.5 -me-1.5 size-11 justify-center p-0 text-dimmed md:mt-0 md:me-0 md:size-7"
                :aria-label="t('cards.reminders.more', { name: item.name })"
              />
            </UDropdownMenu>
            <div
              v-if="!readOnly && item.reminder.at"
              class="col-start-2 col-end-4 row-start-2 flex gap-2"
            >
              <UButton
                color="neutral"
                variant="outline"
                icon="i-tabler-check"
                :class="['flex-1 justify-center rounded-lg max-md:h-11', doneFill]"
                :aria-label="t('cards.reminders.doneName', { name: item.name })"
                :disabled="busy"
                @click="complete(item.reminder)"
              >
                {{ t('cards.reminders.done') }}
              </UButton>
              <UDropdownMenu :items="snoozeItems(item.reminder.id)">
                <UButton
                  color="neutral"
                  variant="outline"
                  icon="i-tabler-clock"
                  :class="['flex-1 justify-center rounded-lg max-md:h-11', snoozeFill]"
                  :aria-label="t('cards.reminders.snoozeName', { name: item.name })"
                  :disabled="busy"
                >
                  {{ t('cards.reminders.snooze') }}
                </UButton>
                <template #item-trailing="{ item: choice }">
                  <span class="text-xs text-dimmed">{{ choice.hint }}</span>
                </template>
              </UDropdownMenu>
            </div>
          </div>
          <form
            v-if="picking === item.reminder.id"
            class="flex flex-wrap items-center gap-2 px-4 pb-3"
            @submit.prevent="snooze(item.reminder.id, toInstant(pickDate, pickTime, timeZone))"
            @keydown.esc.stop.prevent="picking = undefined"
          >
            <input
              v-model="pickDate"
              type="date"
              required
              :aria-label="t('cards.reminders.date')"
              class="h-11 rounded-md border border-default bg-default px-2.5 text-base text-highlighted md:h-8 md:text-[13px]"
            >
            <input
              v-model="pickTime"
              type="time"
              required
              :aria-label="t('cards.reminders.time')"
              class="h-11 rounded-md border border-default bg-default px-2.5 text-base text-highlighted md:h-8 md:text-[13px]"
            >
            <UButton
              type="submit"
              :loading="busy"
            >
              {{ t('cards.reminders.snooze') }}
            </UButton>
            <UButton
              color="neutral"
              variant="ghost"
              @click="picking = undefined"
            >
              {{ t('cards.reminders.cancel') }}
            </UButton>
          </form>
        </div>
      </div>
      <p
        v-else-if="editing !== 'new'"
        class="px-4 py-3.5 text-[13px] text-muted"
      >
        {{ t(readOnly ? 'cards.reminders.none' : 'cards.reminders.empty') }}
      </p>
      <CardReminderForm
        v-if="editing === 'new' && !readOnly"
        :endpoint="endpoint"
        :fields="fields"
        :phone="phone"
        @saved="saved"
        @cancel="close"
      />
    </div>
    <p
      v-if="error || failure"
      role="alert"
      class="text-sm text-error"
    >
      {{ failure || t('cards.reminders.loadError') }}
    </p>

    <UModal
      v-model:open="removeOpen"
      :title="t('cards.reminders.deleteTitle')"
      :description="t('cards.reminders.deleteText', { name: removing?.name ?? '' })"
      :dismissible="!busy"
    >
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton
            color="neutral"
            variant="ghost"
            autofocus
            @click="removeOpen = false"
          >
            {{ t('cards.reminders.cancel') }}
          </UButton>
          <UButton
            color="error"
            :loading="busy"
            @click="remove"
          >
            {{ t('cards.reminders.deleteConfirm') }}
          </UButton>
        </div>
      </template>
    </UModal>
  </section>
</template>
