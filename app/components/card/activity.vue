<script setup lang="ts">
import type { CardTimelineResponse } from '#shared/contracts/card-timeline'
import type { CardStatus } from '#shared/constants/card'
import { useProjectStore } from '~/stores/project'

const props = defineProps<{ cardKey: string, subject: ActivitySubject, panel?: boolean }>()
const { t, locale } = useI18n()
const timeZone = useTimeZone()
const store = useProjectStore()

// Refetch after every successful card mutation; the server writes the event, so it has to be read back.
const { data, status } = useFetch<CardTimelineResponse>(
  () => `/api/v1/cards/${encodeURIComponent(props.cardKey)}/events`,
  { lazy: true, watch: [() => store.activityVersion] }
)

const entries = computed(() => buildActivity(data.value ?? [], props.subject))

const statuses = ['fromStatus', 'toStatus'] as const

// Status names render as pills in the template; everything else is translated to plain text here.
function plainParams({ params, count }: ActivityEntry) {
  const { fromStatus: _from, toStatus: _to, ...rest } = params
  const named: Record<string, string | number | undefined> = { ...rest, count: count ?? 1 }
  if (params.subject) named.subject = t(`cards.activity.subject.${params.subject}`)
  if (params.section) named.section = t(`cards.detail.backlogSection.${params.section}`)
  return named
}

const badgeTone = {
  progress: 'bg-progress text-inverted',
  done: 'bg-done text-white',
  neutral: 'bg-accented text-highlighted'
}
</script>

<template>
  <section
    aria-labelledby="card-activity-heading"
    class="min-w-0"
    data-card-activity
  >
    <h2
      id="card-activity-heading"
      class="text-xs/[18px] font-semibold tracking-[0.06em] text-dimmed uppercase"
      :class="panel ? 'mb-2' : 'mb-2.5'"
    >
      {{ $t('cards.activity.heading') }}
    </h2>
    <div
      v-if="!data && status !== 'error'"
      class="space-y-3"
      aria-live="polite"
    >
      <USkeleton class="h-5 w-3/4" />
      <USkeleton class="h-5 w-1/2" />
    </div>
    <p
      v-else-if="!data"
      role="alert"
      class="text-[13px] text-dimmed"
    >
      {{ $t('cards.activity.loadError') }}
    </p>
    <p
      v-else-if="!entries.length"
      class="text-[13px] text-dimmed"
    >
      {{ $t('cards.activity.empty') }}
    </p>
    <ol
      v-else
      class="relative flex flex-col gap-3.5 before:absolute before:inset-y-3.5 before:left-[13.5px] before:w-px before:bg-(--ui-border)"
    >
      <li
        v-for="entry in entries"
        :key="entry.id"
        class="flex items-center gap-3.5 text-[13px] text-muted"
        data-activity-entry
      >
        <span
          class="relative size-7 flex-none"
          aria-hidden="true"
        >
          <UAvatar
            :text="initials(entry.actor)"
            alt=""
            class="size-7 ring-[3px] ring-(--ui-bg)"
            :style="{ background: avatarGradient(entry.actor) }"
            :ui="{ fallback: 'text-[11px] font-semibold text-white' }"
          />
          <span
            class="absolute -right-[5px] -bottom-1 grid size-4 place-items-center rounded-full border-2 border-(--ui-bg)"
            :class="badgeTone[entry.tone]"
          >
            <UIcon
              :name="entry.icon"
              class="size-2.5"
            />
          </span>
        </span>
        <span
          class="min-w-0 flex-1 break-words"
          data-activity-text
        >
          <b class="font-semibold text-highlighted">{{ entry.actor }}</b>{{ ' ' }}
          <i18n-t
            :keypath="`cards.activity.${entry.key}`"
            :plural="entry.count ?? 1"
            scope="global"
            tag="span"
          >
            <template
              v-for="(value, name) in plainParams(entry)"
              :key="name"
              #[name]
            >
              {{ value }}
            </template>
            <template
              v-for="name in statuses"
              :key="name"
              #[name]
            >
              <span
                v-if="entry.params[name]"
                class="inline-flex h-5 items-center rounded-full px-2 align-middle text-xs font-medium whitespace-nowrap"
                :class="STATUS_PILL[entry.params[name] as CardStatus]"
                data-activity-status-pill
              >{{ $t(`cards.detail.status.${entry.params[name]}`) }}</span>
            </template>
          </i18n-t>
        </span>
        <time
          class="text-xs whitespace-nowrap text-dimmed"
          :datetime="entry.occurredAt"
        >{{ formatDate(entry.occurredAt, locale, timeZone) }}</time>
      </li>
    </ol>
  </section>
</template>
