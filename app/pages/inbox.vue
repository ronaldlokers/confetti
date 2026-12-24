<script setup lang="ts">
import { NOTIFICATION_PAGE_SIZE, type NotificationListResponse, type NotificationResponse } from '#shared/contracts/notification'
import { useProjectStore } from '~/stores/project'

const { t, locale } = useI18n()
const toast = useToast()
const store = useProjectStore()
const timeZone = useTimeZone()
const today = useCalendarDay()
const now = useNow()
const { unread, version, saving, refresh, setRead, markAllRead } = useNotifications()
useHead({ title: () => t('notifications.inbox') })

const FILTERS = ['all', 'unread'] as const
const filter = ref<(typeof FILTERS)[number]>('all')
const items = ref<NotificationResponse[]>()
const cursor = ref<string | null>(null)
const failed = ref(false)
const loadingMore = ref(false)
// How many the person asked to see. A refresh reads that many again, so loaded pages stay.
let wanted = NOTIFICATION_PAGE_SIZE
let latestLoad = 0

// Typed as any text: resolving the route's type is too deep for TypeScript.
const address: string = '/api/v1/notifications'

/** Reads on from `start` until enough are shown. A newer load, or a change on its way to the server, makes this one stale. */
async function load(start: NotificationResponse[] = [], before: string | null = null) {
  const current = ++latestLoad
  const stale = () => current !== latestLoad || saving.value > 0
  let list = start
  let next = before
  try {
    do {
      const page = await $fetch<NotificationListResponse>(address, {
        query: { before: next ?? undefined, unread: filter.value === 'unread' ? 'true' : undefined }
      })
      if (stale()) return
      list = [...list, ...page.items]
      next = page.nextCursor
    } while (next && list.length < wanted)
    items.value = list
    cursor.value = next
    failed.value = false
  } catch {
    if (!stale()) failed.value = true
  }
}

async function loadMore() {
  if (loadingMore.value) return
  loadingMore.value = true
  wanted = (items.value?.length ?? 0) + NOTIFICATION_PAGE_SIZE
  await load(items.value, cursor.value)
  loadingMore.value = false
}

function show(next: (typeof FILTERS)[number]) {
  if (filter.value === next) return
  filter.value = next
  items.value = undefined
  wanted = NOTIFICATION_PAGE_SIZE
  void load()
}

onMounted(() => load())
watch(version, () => load())

const heading = useTemplateRef<HTMLElement>('heading')
const list = useTemplateRef<HTMLElement>('list')

function changeRead(notification: NotificationResponse, read: boolean) {
  const index = items.value?.findIndex(item => item.id === notification.id) ?? -1
  void setRead(notification, read)
  const leaves = read && filter.value === 'unread'
  items.value = leaves
    ? items.value?.filter(item => item.id !== notification.id)
    : items.value?.map(item => item.id === notification.id ? { ...item, read } : item)
  // The button that had the focus is gone: go on with the row that took its place.
  if (leaves) void focusRow(items.value?.[Math.min(index, items.value.length - 1)]?.id)
}

async function focusRow(id?: string) {
  await nextTick()
  const link = id && list.value?.querySelector<HTMLElement>(`[data-notification="${id}"] [data-notification-link]`)
  ;(link || heading.value)?.focus()
}

function readAll() {
  if (!unread.value) return
  void markAllRead()
  items.value = filter.value === 'unread' ? [] : items.value?.map(item => ({ ...item, read: true }))
  cursor.value = filter.value === 'unread' ? null : cursor.value
}
const shortcuts = useCharacterShortcut('shift_m', readAll)

async function setWatching(key: string, watching: boolean) {
  try {
    await store.setWatching(key, watching)
  } catch {
    toast.add({ title: t('cards.watch.saveError'), color: 'error' })
    return false
  }
  items.value = items.value?.map(item => item.card.key === key ? { ...item, watching } : item)
  void refresh()
  return true
}

async function unwatch({ id, card: { key } }: NotificationResponse) {
  if (!await setWatching(key, false)) return
  void focusRow(id)
  toast.add({
    ...archiveToast(t('notifications.undo'), () => void setWatching(key, true)),
    icon: 'i-tabler-eye-off',
    title: t('notifications.unwatched', { key })
  })
}

const groups = computed(() => groupNotifications(items.value ?? [], today.value, timeZone.value))

function times(iso: string, group: NotificationGroup) {
  const time = formatTime(iso, locale.value, timeZone.value)
  if (group === 'today') {
    const { unit, count } = elapsed(iso, now.value)
    return { time: t(`notifications.ago.${unit}`, { count }, count), shortTime: t(`notifications.short.${unit}`, { count }) }
  }
  if (group === 'yesterday') return { time: t('notifications.dayTime', { day: t('notifications.group.yesterday'), time }), shortTime: time }
  if (group === 'week') {
    const day = new Intl.DateTimeFormat(locale.value, { weekday: 'short', timeZone: timeZone.value }).format(new Date(iso))
    return { time: t('notifications.dayTime', { day, time }), shortTime: day }
  }
  const full = t('notifications.dayTime', { day: formatDate(iso, locale.value, timeZone.value), time })
  return { time: full, shortTime: full }
}
</script>

<template>
  <AppPage :breadcrumb="[{ label: $t('notifications.inbox'), icon: 'i-tabler-inbox' }]">
    <template #actions>
      <UButton
        v-if="unread"
        color="neutral"
        variant="ghost"
        icon="i-tabler-checks"
        class="size-11 justify-center lg:hidden"
        :aria-label="$t('notifications.markAllRead')"
        data-mark-all-mobile
        @click="readAll"
      />
    </template>
    <div class="mx-auto flex w-full max-w-[900px] flex-col text-sm/normal lg:gap-5 lg:px-6 lg:pt-8 lg:pb-16">
      <div class="flex flex-wrap items-end gap-4 max-lg:border-b max-lg:border-default max-lg:px-4 max-lg:py-3">
        <div class="flex min-w-0 flex-1 flex-col gap-1 max-lg:sr-only">
          <h1
            ref="heading"
            tabindex="-1"
            class="text-[28px]/9 font-semibold tracking-[-0.02em] text-highlighted outline-none"
          >
            {{ $t('notifications.inbox') }}
          </h1>
          <p class="text-[13px] text-muted">
            {{ $t('notifications.subtitle') }}
          </p>
        </div>
        <div
          role="group"
          :aria-label="$t('notifications.show')"
          class="flex gap-0.5 rounded-lg bg-accented p-[3px] max-lg:w-full"
        >
          <button
            v-for="option in FILTERS"
            :key="option"
            type="button"
            class="inline-flex h-7 cursor-pointer items-center justify-center gap-1.5 rounded-md px-3 text-xs font-medium text-muted hover:text-highlighted focus-visible:outline-2 focus-visible:outline-primary aria-pressed:bg-elevated aria-pressed:text-highlighted aria-pressed:ring aria-pressed:ring-(--ui-border) max-lg:h-9 max-lg:flex-1"
            :aria-pressed="filter === option"
            :data-inbox-filter="option"
            @click="show(option)"
          >
            {{ $t(`notifications.filter.${option}`) }}
            <NotificationsCount
              v-if="option === 'unread'"
              :count="unread"
            />
          </button>
        </div>
        <!-- Not `disabled` when nothing is unread: that would drop keyboard focus from the button just pressed. -->
        <UButton
          icon="i-tabler-checks"
          class="max-lg:hidden"
          :class="!unread && 'cursor-not-allowed opacity-50'"
          :aria-disabled="!unread"
          :aria-keyshortcuts="shortcuts ? 'Shift+M' : undefined"
          data-mark-all
          @click="readAll"
        >
          {{ $t('notifications.markAllRead') }}
          <UKbd
            v-if="shortcuts"
            value="⇧M"
            variant="onPrimary"
            aria-hidden="true"
          />
        </UButton>
      </div>

      <UAlert
        v-if="failed"
        color="error"
        role="alert"
        :description="$t('notifications.loadError')"
      />
      <div
        v-if="!items && !failed"
        class="space-y-3 max-lg:p-4"
      >
        <USkeleton
          v-for="line in 3"
          :key="line"
          class="h-14 w-full"
        />
      </div>
      <div
        v-else-if="items?.length"
        ref="list"
        class="flex flex-col lg:gap-5"
      >
        <section
          v-for="({ group, items: shown }, index) in groups"
          :key="group"
          :aria-labelledby="`inbox-${group}`"
          class="lg:overflow-hidden lg:rounded-xl lg:border lg:border-default lg:bg-elevated"
          :data-inbox-group="group"
        >
          <h2
            :id="`inbox-${group}`"
            class="px-4 pt-3.5 pb-1.5 text-xs/[18px] font-semibold tracking-[0.06em] text-dimmed uppercase lg:border-b lg:border-default lg:py-2.5"
          >
            {{ $t(`notifications.group.${group}`) }}
            <!-- The last group goes on in what is not loaded yet, so its count would be wrong. -->
            <span
              v-if="!cursor || index < groups.length - 1"
              class="max-lg:hidden"
            >· {{ shown.length }}</span>
          </h2>
          <ul>
            <NotificationsRow
              v-for="item in shown"
              :key="item.id"
              :notification="item"
              v-bind="times(item.createdAt, group)"
              @open="setRead(item, true)"
              @read="changeRead(item, $event)"
              @unwatch="unwatch(item)"
            />
          </ul>
        </section>
        <UButton
          v-if="cursor"
          color="neutral"
          variant="outline"
          class="self-center max-lg:my-4 max-lg:h-11"
          :loading="loadingMore"
          data-load-more
          @click="loadMore"
        >
          {{ $t('notifications.loadMore') }}
        </UButton>
      </div>
      <div
        v-else-if="items"
        class="flex flex-col items-center gap-2 px-6 py-14 text-center lg:rounded-xl lg:border lg:border-default lg:bg-elevated"
        data-caught-up
      >
        <span class="mb-1 grid size-14 place-items-center rounded-full bg-accented lg:size-12">
          <UIcon
            name="i-tabler-circle-check"
            class="size-[26px] text-done"
            aria-hidden="true"
          />
        </span>
        <h2 class="text-[17px] font-semibold text-highlighted lg:text-base">
          {{ $t('notifications.caughtUp') }}
        </h2>
        <p class="max-w-[360px] text-muted lg:text-[13px]">
          {{ $t(filter === 'unread' ? 'notifications.emptyUnread' : 'notifications.empty') }}
        </p>
        <UButton
          v-if="filter === 'unread'"
          color="neutral"
          variant="outline"
          class="mt-2 max-lg:h-11"
          @click="show('all')"
        >
          {{ $t('notifications.showAll') }}
        </UButton>
      </div>
    </div>
  </AppPage>
</template>
