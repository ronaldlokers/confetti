<script setup lang="ts">
import type { MyReminderResponse } from '#shared/contracts/card-reminder'

const { t, locale } = useI18n()
const timeZone = useTimeZone()
const phone = useIsPhone()
const cardLink = useContextualCardLink()
const reminderText = useReminderText()
useHead({ title: () => t('today.title') })

// Typed as any text: resolving the route's type is too deep for TypeScript.
const address: string = '/api/v1/reminders'
const signals = useProjectSignals()
const { data, error, refresh } = useLazyFetch<MyReminderResponse[]>(address, { server: false, watch: [signals] })
const now = useNow()

function item(reminder: MyReminderResponse, today: string) {
  const day = dayKey(reminder.at, timeZone.value)
  const yesterday = dayKey(new Date(Date.parse(`${today}T12:00:00Z`) - 86_400_000).toISOString(), 'UTC')
  const overdue = Date.parse(reminder.at) < now.value
  return {
    ...reminder,
    day,
    overdue,
    when: day === yesterday
      ? t('today.yesterday', { time: formatTime(reminder.at, locale.value, timeZone.value) })
      : reminderText.when(reminder.at, new Date(now.value))
  }
}

// The list comes soonest first, so the project with the most urgent reminder leads and its rows are in order.
function byProject(items: ReturnType<typeof item>[]) {
  const groups = new Map<string, { id: string, name: string, items: typeof items }>()
  for (const entry of items) {
    const group = groups.get(entry.project.id) ?? { ...entry.project, items: [] }
    group.items.push(entry)
    groups.set(entry.project.id, group)
  }
  return [...groups.values()]
}

const sections = computed(() => {
  const today = dayKey(new Date(now.value).toISOString(), timeZone.value)
  const items = (data.value ?? []).map(reminder => item(reminder, today))
  return [
    { upcoming: false, groups: byProject(items.filter(entry => entry.day <= today)) },
    { upcoming: true, groups: byProject(items.filter(entry => entry.day > today)) }
  ]
})

const busy = ref(false)
const failure = ref('')
// The reminder whose own snooze date and time is being picked.
const picking = ref<string>()
const heading = useTemplateRef<HTMLElement>('heading')

async function send(reminder: MyReminderResponse, action: 'complete' | 'snooze', body: object) {
  if (busy.value) return
  busy.value = true
  failure.value = ''
  try {
    await $fetch(`/api/v1/cards/${reminder.card.key}/reminders/${reminder.id}/${action}`, { method: 'POST', body })
    picking.value = undefined
  } catch (cause) {
    failure.value = (cause as { data?: { error?: { message?: string } } }).data?.error?.message || t('cards.reminders.failed')
  }
  // Also after a failure: someone else may have moved or removed it.
  await refresh()
  busy.value = false
  // The row that had the focus may be gone or have moved.
  await nextTick()
  if (document.activeElement === document.body) heading.value?.focus()
}

const complete = (reminder: MyReminderResponse) => send(reminder, 'complete', { at: reminder.at })
const snooze = (reminder: MyReminderResponse, until: string) => send(reminder, 'snooze', { until })
const snoozeItems = (reminder: MyReminderResponse) => reminderText.snoozeItems(
  new Date(now.value), until => snooze(reminder, until), () => (picking.value = reminder.id))

const columns = 'grid grid-cols-[150px_minmax(0,1fr)_minmax(0,1fr)_70px] items-center gap-3 px-4'
const square = 'size-8 justify-center rounded-lg p-0'
const doneFill = 'bg-done text-on-done ring-done hover:bg-done/90 active:bg-done/90 disabled:bg-done aria-disabled:bg-done'
const snoozeFill = 'bg-primary/15 text-primary ring-transparent hover:bg-primary/25 active:bg-primary/25 disabled:bg-primary/15'
</script>

<template>
  <AppPage :breadcrumb="[{ label: t('today.title'), icon: 'i-tabler-calendar-event' }]">
    <div class="mx-auto flex w-full max-w-[900px] flex-col gap-4 p-4 text-sm/normal lg:gap-5 lg:px-6 lg:pt-8 lg:pb-16">
      <div class="max-lg:sr-only">
        <h1
          ref="heading"
          tabindex="-1"
          class="text-[28px]/9 font-semibold tracking-[-0.02em] text-highlighted"
        >
          {{ t('today.title') }}
        </h1>
        <p class="text-[13px] text-muted">
          {{ t('today.subtitle') }}
        </p>
      </div>

      <p
        v-if="error || failure"
        role="alert"
        class="text-sm text-error"
      >
        {{ failure || t('cards.reminders.loadError') }}
      </p>

      <template v-if="data">
        <template
          v-for="section in sections"
          :key="String(section.upcoming)"
        >
          <div
            v-if="!section.upcoming && !section.groups.length"
            class="flex flex-col items-center gap-2 rounded-xl border border-default bg-elevated px-6 py-14 text-center"
          >
            <UIcon
              name="i-tabler-circle-check"
              class="size-8 text-done"
              aria-hidden="true"
            />
            <h2 class="text-base font-semibold text-highlighted">
              {{ t('today.emptyTitle') }}
            </h2>
            <p class="max-w-[360px] text-[13px] text-muted">
              {{ t('today.emptyText') }}
            </p>
          </div>
          <h2
            v-if="section.upcoming && section.groups.length"
            class="text-lg font-semibold text-highlighted"
          >
            {{ t('today.upcoming') }}
          </h2>

          <section
            v-for="group in section.groups"
            :key="group.id"
            :aria-label="section.upcoming ? t('today.upcomingGroup', { name: group.name }) : group.name"
            class="overflow-hidden rounded-xl border border-default bg-elevated"
          >
            <component
              :is="section.upcoming ? 'h3' : 'h2'"
              class="border-b border-default px-4 py-2.5 text-xs/[18px] font-semibold tracking-[0.06em] text-dimmed uppercase"
            >
              {{ group.name }} · {{ group.items.length }}
            </component>
            <ol
              v-if="phone"
              class="divide-y divide-default"
            >
              <li
                v-for="entry in group.items"
                :key="entry.id"
                class="flex flex-col gap-2.5 p-3.5"
                data-reminder
              >
                <NuxtLink
                  :to="cardLink(entry.card.key)"
                  class="flex min-w-0 flex-col gap-0.5"
                >
                  <span class="truncate font-semibold text-highlighted"><span class="font-bold text-primary">{{ entry.card.key }}</span> {{ entry.card.title }}</span>
                  <span
                    v-if="entry.note"
                    class="text-[13px] wrap-anywhere text-muted"
                  >{{ entry.note }}</span>
                  <span
                    class="text-xs"
                    :class="entry.overdue ? 'font-semibold text-error' : 'text-dimmed'"
                  >{{ entry.overdue ? `${t('cards.reminders.overdue')} · ` : '' }}{{ entry.when }}</span>
                </NuxtLink>
                <div
                  v-if="entry.canChange"
                  class="flex gap-2"
                >
                  <UButton
                    color="neutral"
                    variant="outline"
                    icon="i-tabler-check"
                    :class="['h-11 flex-1 justify-center rounded-lg', doneFill]"
                    :aria-label="t('today.doneName', { key: entry.card.key })"
                    :disabled="busy"
                    @click="complete(entry)"
                  >
                    {{ t('cards.reminders.done') }}
                  </UButton>
                  <UDropdownMenu :items="snoozeItems(entry)">
                    <UButton
                      color="neutral"
                      variant="outline"
                      icon="i-tabler-clock"
                      :class="['h-11 flex-1 justify-center rounded-lg', snoozeFill]"
                      :aria-label="t('today.snoozeName', { key: entry.card.key })"
                      :disabled="busy"
                    >
                      {{ t('cards.reminders.snooze') }}
                    </UButton>
                    <template #item-trailing="{ item: choice }">
                      <span class="text-xs text-dimmed">{{ choice.hint }}</span>
                    </template>
                  </UDropdownMenu>
                </div>
                <CardSnoozeForm
                  v-if="picking === entry.id"
                  class="!px-0 !pb-0"
                  :busy="busy"
                  @snooze="until => snooze(entry, until)"
                  @cancel="picking = undefined"
                />
              </li>
            </ol>
            <div
              v-else
              role="table"
              :aria-label="section.upcoming ? t('today.upcomingGroup', { name: group.name }) : group.name"
              class="divide-y divide-default"
            >
              <div
                role="row"
                :class="columns"
                class="py-2 text-xs font-semibold text-dimmed"
              >
                <span role="columnheader">{{ t('cards.reminders.when') }}</span>
                <span role="columnheader">{{ t('today.card') }}</span>
                <span role="columnheader">{{ t('today.note') }}</span>
                <span role="columnheader"><span class="sr-only">{{ t('cards.reminders.actions') }}</span></span>
              </div>
              <div
                v-for="entry in group.items"
                :key="entry.id"
                data-reminder
              >
                <div
                  role="row"
                  :class="columns"
                  class="py-3 text-[13px]"
                >
                  <span
                    role="cell"
                    class="flex min-w-0 flex-col"
                  >
                    <span
                      class="font-semibold"
                      :class="entry.overdue ? 'text-error' : 'text-highlighted'"
                    >{{ entry.when }}</span>
                    <span
                      v-if="entry.overdue"
                      class="text-xs text-error"
                    >{{ t('cards.reminders.overdue') }}</span>
                  </span>
                  <span
                    role="cell"
                    class="min-w-0"
                  >
                    <NuxtLink
                      :to="cardLink(entry.card.key)"
                      class="block truncate font-semibold text-highlighted hover:underline"
                    ><span class="font-bold text-primary">{{ entry.card.key }}</span> {{ entry.card.title }}</NuxtLink>
                  </span>
                  <span
                    role="cell"
                    class="min-w-0 wrap-anywhere text-muted"
                  >{{ entry.note }}</span>
                  <span
                    role="cell"
                    class="flex justify-end gap-1.5"
                  >
                    <template v-if="entry.canChange">
                      <UButton
                        color="neutral"
                        variant="outline"
                        icon="i-tabler-check"
                        :class="[square, doneFill]"
                        :aria-label="t('today.completeName', { key: entry.card.key })"
                        :title="t('today.completeName', { key: entry.card.key })"
                        :disabled="busy"
                        @click="complete(entry)"
                      />
                      <UDropdownMenu :items="snoozeItems(entry)">
                        <UButton
                          color="neutral"
                          variant="outline"
                          icon="i-tabler-clock"
                          :class="[square, snoozeFill]"
                          :aria-label="t('today.snoozeName', { key: entry.card.key })"
                          :title="t('today.snoozeName', { key: entry.card.key })"
                          :disabled="busy"
                        />
                        <template #item-trailing="{ item: choice }">
                          <span class="text-xs text-dimmed">{{ choice.hint }}</span>
                        </template>
                      </UDropdownMenu>
                    </template>
                  </span>
                </div>
                <CardSnoozeForm
                  v-if="picking === entry.id"
                  :busy="busy"
                  @snooze="until => snooze(entry, until)"
                  @cancel="picking = undefined"
                />
              </div>
            </div>
          </section>
        </template>
      </template>
    </div>
  </AppPage>
</template>
