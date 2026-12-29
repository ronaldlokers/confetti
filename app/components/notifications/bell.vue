<script setup lang="ts">
// The bell in the top bar: the unread count, and the newest notifications in a popover.
const { t } = useI18n()
const route = useRoute()
const { latest, unread, setRead, markAllRead } = useNotifications()
const shortcuts = useCharacterShortcutsEnabled()
const now = useNow()
const open = ref(false)
watch(() => route.fullPath, () => {
  open.value = false
})
const label = computed(() => unread.value ? t('notifications.bellUnread', { count: unread.value }) : t('notifications.title'))

function time(iso: string) {
  const { unit, count } = elapsed(iso, now.value)
  return t(`notifications.short.${unit}`, { count })
}
</script>

<template>
  <UPopover
    v-model:open="open"
    :content="{ 'align': 'end', 'collisionPadding': 8, 'aria-labelledby': 'notifications-heading' } as object"
    :ui="{ content: 'w-[400px] max-w-[calc(100vw-1rem)] overflow-hidden rounded-xl bg-elevated' }"
  >
    <button
      type="button"
      class="tap-target relative grid size-7 flex-none cursor-pointer place-items-center rounded-md text-muted hover:bg-accented hover:text-highlighted focus-visible:outline-2 focus-visible:outline-primary"
      :class="(open || route.path === '/inbox') && 'bg-accented text-highlighted'"
      :aria-label="label"
      :title="$t('notifications.title')"
      :aria-keyshortcuts="shortcuts ? 'G I' : undefined"
      data-notification-bell
    >
      <UIcon
        name="i-tabler-bell"
        class="size-4"
      />
      <span
        v-if="unread"
        class="absolute -top-1.5 -right-1.5 grid h-[18px] min-w-[18px] place-items-center rounded-full border-2 border-(--ui-bg-muted) bg-button px-[3px] text-[11px]/none font-bold text-on-button"
        aria-hidden="true"
        data-bell-count
      >{{ unread > 99 ? '99+' : unread }}</span>
    </button>
    <template #content>
      <div class="flex min-h-[50px] items-center gap-2 py-2.5 ps-4 pe-2.5">
        <h2
          id="notifications-heading"
          class="text-[15px] font-semibold text-highlighted"
        >
          {{ $t('notifications.title') }}
        </h2>
        <NotificationsCount :count="unread" />
        <span class="flex-1" />
        <UButton
          v-if="unread"
          color="neutral"
          variant="ghost"
          size="sm"
          icon="i-tabler-checks"
          @click="markAllRead"
        >
          {{ $t('notifications.markAllRead') }}
        </UButton>
      </div>
      <ol
        v-if="unread"
        :aria-label="$t('notifications.latest')"
        class="max-h-[60vh] overflow-y-auto border-t border-default"
      >
        <NotificationsRow
          v-for="item in latest"
          :key="item.id"
          :notification="item"
          :time="time(item.createdAt)"
          compact
          @open="setRead(item, true); open = false"
        />
      </ol>
      <div
        v-else
        class="flex flex-col items-center gap-1.5 border-t border-default px-6 py-8 text-center text-[13px]"
        data-caught-up
      >
        <UIcon
          name="i-tabler-circle-check"
          class="size-7 text-done"
          aria-hidden="true"
        />
        <b class="font-semibold text-highlighted">{{ $t('notifications.caughtUp') }}</b>
        <span class="text-muted">{{ $t('notifications.caughtUpBell') }}</span>
      </div>
      <div class="border-t border-default bg-accented p-2.5">
        <UButton
          to="/inbox"
          color="neutral"
          variant="outline"
          icon="i-tabler-inbox"
          block
          class="justify-start bg-elevated"
        >
          {{ $t('notifications.openInbox') }}
          <span
            v-if="shortcuts"
            class="ms-auto flex gap-1"
            aria-hidden="true"
          >
            <UKbd value="G" />
            <UKbd value="I" />
          </span>
        </UButton>
      </div>
    </template>
  </UPopover>
</template>
