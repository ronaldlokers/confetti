<script setup lang="ts">
import type { CardTimelineResponse } from '#shared/contracts/card-timeline'
import { useProjectStore } from '~/stores/project'

const props = defineProps<{ cardKey: string, subject: ActivitySubject, panel?: boolean }>()
const { locale } = useI18n()
const timeZone = useTimeZone()
const store = useProjectStore()

// Refetch after every successful card mutation; the server writes the event, so it has to be read back.
const { data, status } = useFetch<CardTimelineResponse>(
  () => `/api/v1/cards/${encodeURIComponent(props.cardKey)}/events`,
  { lazy: true, watch: [() => store.activityVersion] }
)

const entries = computed(() => buildActivity(data.value ?? [], props.subject))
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
      <CardActivityEntry
        v-for="entry in entries"
        :key="entry.id"
        :actor="entry.actor"
        :icon="entry.icon"
        :tone="entry.tone"
        :keypath="`cards.activity.${entry.key}`"
        :params="entry.params"
        :count="entry.count"
        :datetime="entry.occurredAt"
        :time="formatDate(entry.occurredAt, locale, timeZone)"
      />
    </ol>
  </section>
</template>
