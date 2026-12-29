<script setup lang="ts">
import type { NotificationResponse } from '#shared/contracts/notification'

// One notification, in the bell (`compact`) and in the inbox. `time` is the text on wide screens, `shortTime` on narrow
// ones. Only the inbox has row actions, and only with a mouse or trackpad.
const props = defineProps<{ notification: NotificationResponse, time: string, shortTime?: string, compact?: boolean }>()
const emit = defineEmits<{ open: [], read: [read: boolean], unwatch: [] }>()
const { t } = useI18n()
const me = useSessionUser()

const verb = computed(() => {
  const { kind, actor, person } = props.notification
  if ((kind !== 'assigned' && kind !== 'unassigned') || !person) return t(`notifications.verb.${kind}`)
  if (person.id === me.value?.id) return t(`notifications.verb.${kind}`)
  if (person.id === actor.id) return t(`notifications.verb.${kind}Self`)
  return t(`notifications.verb.${kind}Other`, { name: person.name })
})
const to = computed(() => ({
  path: `/cards/${props.notification.card.key}`,
  hash: props.notification.commentId ? commentHash(props.notification.commentId) : ''
}))

const badges = {
  mentioned: { icon: 'i-tabler-at', class: 'bg-button text-on-button' },
  assigned: { icon: 'i-tabler-user-plus', class: 'bg-accented text-highlighted' },
  unassigned: { icon: 'i-tabler-user-minus', class: 'bg-accented text-highlighted' },
  commented: { icon: 'i-tabler-message', class: 'bg-accented text-highlighted' },
  status: { icon: 'i-tabler-arrow-right', class: 'bg-progress-soft text-progress' }
}
const badge = computed(() => badges[props.notification.kind])
const actionClass = 'grid size-8 cursor-pointer place-items-center rounded-lg text-muted hover:bg-elevated hover:text-highlighted focus-visible:outline-2 focus-visible:outline-primary'
</script>

<template>
  <li
    class="group flex items-start border-t border-default first:border-t-0 hover:bg-accented"
    :class="compact ? 'gap-2.5 py-2.5 ps-2.5 pe-3.5' : 'gap-3 py-3 ps-2.5 pe-3 max-lg:ps-3 max-lg:pe-4 lg:focus-within:bg-accented'"
    :data-notification="notification.id"
  >
    <span
      class="size-2 flex-none rounded-full"
      :class="[compact ? 'mt-2.5' : 'mt-3', !notification.read && 'bg-primary']"
      aria-hidden="true"
    />
    <span
      class="relative flex-none"
      :class="compact ? 'size-7' : 'size-8'"
      aria-hidden="true"
    >
      <UAvatar
        v-if="notification.actor.agent"
        icon="i-tabler-robot"
        alt=""
        class="size-full bg-tint"
        :ui="{ icon: 'size-4 text-primary' }"
      />
      <UAvatar
        v-else
        :text="initials(notification.actor.name)"
        alt=""
        class="size-full"
        :style="{ background: avatarColor(notification.actor.name) }"
        :ui="{ fallback: 'text-[11px] font-semibold text-on-solid' }"
      />
      <span
        class="absolute -right-[5px] -bottom-1 grid size-4 place-items-center rounded-full border-2 border-(--ui-bg-elevated) group-hover:border-(--ui-bg-accented)"
        :class="badge.class"
      >
        <UIcon
          :name="badge.icon"
          class="size-[9px]"
        />
      </span>
    </span>
    <NuxtLink
      :to="to"
      class="flex min-w-0 flex-1 flex-col gap-[3px] rounded-sm text-[13px]/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      :class="notification.read ? 'text-muted' : 'text-highlighted'"
      data-notification-link
      @click="emit('open')"
      @auxclick="$event.button === 1 && emit('open')"
    >
      <!-- On a phone the inbox puts the time on the first line, so the title gets the row's width. -->
      <span class="flex gap-2">
        <span class="min-w-0 flex-1 break-words">
          <b class="font-semibold text-highlighted">{{ notification.actor.name }}</b> {{ verb }}
          <AgentBadge v-if="notification.actor.agent" />
        </span>
        <time
          v-if="!compact"
          :datetime="notification.createdAt"
          class="flex-none text-xs/5 whitespace-nowrap text-dimmed lg:hidden"
        >{{ shortTime ?? time }}</time>
      </span>
      <span
        class="flex min-w-0 gap-2"
        :class="compact ? 'items-center' : 'items-center max-lg:items-start'"
      >
        <CardKey :card-key="notification.card.key" />
        <span :class="compact ? 'truncate' : 'max-lg:line-clamp-2 max-lg:break-words lg:truncate'">{{ notification.card.title }}</span>
        <span
          v-if="!notification.read"
          class="sr-only"
        >{{ $t('notifications.unread') }}</span>
      </span>
      <span
        v-if="notification.excerpt"
        class="truncate text-muted"
        data-notification-excerpt
      >{{ notification.excerpt }}</span>
      <span
        v-else-if="notification.status"
        class="flex flex-wrap items-center gap-1.5"
      >
        <template
          v-for="side in (['from', 'to'] as const)"
          :key="side"
        >
          <UIcon
            v-if="side === 'to'"
            name="i-tabler-arrow-right"
            class="size-3 text-dimmed"
            aria-hidden="true"
          />
          <span
            class="inline-flex h-5 items-center rounded-full px-2 text-xs font-medium whitespace-nowrap"
            :class="STATUS_PILL[notification.status[side].category]"
          >{{ notification.status[side].name ?? $t(`cards.detail.status.${notification.status[side].category}`) }}</span>
        </template>
      </span>
    </NuxtLink>
    <!-- The actions lie over the time, so the row keeps its width when they show. -->
    <span
      class="grid flex-none items-start justify-items-end *:[grid-area:1/1]"
      :class="!compact && 'max-lg:hidden'"
    >
      <time
        :datetime="notification.createdAt"
        class="mt-1.5 text-xs whitespace-nowrap text-dimmed"
        :class="!compact && 'lg:pointer-fine:group-focus-within:opacity-0 lg:pointer-fine:group-hover:opacity-0'"
      >
        <template v-if="shortTime">
          <span class="lg:hidden">{{ shortTime }}</span>
          <span class="max-lg:hidden">{{ time }}</span>
        </template>
        <template v-else>{{ time }}</template>
      </time>
      <span
        v-if="!compact"
        class="hidden gap-0.5 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 lg:pointer-fine:flex"
        data-notification-actions
      >
        <button
          type="button"
          :class="actionClass"
          :aria-label="$t(notification.read ? 'notifications.markUnread' : 'notifications.markRead')"
          :title="$t(notification.read ? 'notifications.markUnread' : 'notifications.markRead')"
          @click="emit('read', !notification.read)"
        >
          <UIcon
            :name="notification.read ? 'i-tabler-mail' : 'i-tabler-mail-opened'"
            class="size-4"
          />
        </button>
        <button
          v-if="notification.watching"
          type="button"
          :class="actionClass"
          :aria-label="$t('notifications.unwatch')"
          :title="$t('notifications.unwatch')"
          @click="emit('unwatch')"
        >
          <UIcon
            name="i-tabler-eye-off"
            class="size-4"
          />
        </button>
        <NuxtLink
          :to="to"
          :class="actionClass"
          :aria-label="$t('notifications.openCard')"
          :title="$t('notifications.openCard')"
          @click="emit('open')"
        >
          <UIcon
            name="i-tabler-external-link"
            class="size-4"
          />
        </NuxtLink>
      </span>
    </span>
  </li>
</template>
