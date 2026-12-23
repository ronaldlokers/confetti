<script setup lang="ts">
import { PROJECT_TIMELINE_DEFAULT_LIMIT, type ProjectTimelineEvent, type ProjectTimelineResponse } from '#shared/contracts/project-timeline'

const props = defineProps<{ projectId: string }>()
const { locale } = useI18n()
const timeZone = useTimeZone()

const url = computed(() => `/api/v1/projects/${props.projectId}/timeline`)
const query = { limit: PROJECT_TIMELINE_DEFAULT_LIMIT }
const { data, status, refresh } = useFetch<ProjectTimelineResponse>(url, { lazy: true, server: false, query })

// Pages after the first are fetched on demand and appended; a refresh of the first page starts over.
const older = ref<ProjectTimelineEvent[]>([])
const olderPage = ref<Pick<ProjectTimelineResponse, 'hasMore' | 'nextCursor'>>()
const loadingMore = ref(false)
const moreFailed = ref(false)
watch(data, () => {
  older.value = []
  olderPage.value = undefined
})

const hasMore = computed(() => (olderPage.value ?? data.value)?.hasMore ?? false)
const timeline = computed(() => buildProjectTimeline([...(data.value?.events ?? []), ...older.value], timeZone.value))
// The start of the project only closes the timeline once nothing earlier is left to load.
const start = computed(() => hasMore.value ? undefined : timeline.value.start)

async function showEarlier() {
  loadingMore.value = true
  moreFailed.value = false
  try {
    const page = await $fetch<ProjectTimelineResponse>(url.value, { query: { ...query, before: (olderPage.value ?? data.value)?.nextCursor } })
    older.value.push(...page.events)
    olderPage.value = page
  } catch {
    moreFailed.value = true
  } finally {
    loadingMore.value = false
  }
}

const day = (iso: string) => formatDate(iso, locale.value, timeZone.value)
const time = (iso: string) => formatTime(iso, locale.value, timeZone.value)
const rail = 'relative flex flex-col gap-3.5 px-4 pb-3 before:absolute before:inset-y-3.5 before:left-[29.5px] before:w-px before:bg-(--ui-border)'
</script>

<template>
  <section
    aria-labelledby="project-timeline-heading"
    class="min-w-0"
    data-project-timeline
  >
    <h2
      id="project-timeline-heading"
      class="mb-3 text-[15px] font-semibold text-highlighted"
    >
      {{ $t('projects.timeline.heading') }}
    </h2>
    <div
      v-if="!data && status !== 'error'"
      class="space-y-3 rounded-xl border border-default bg-default p-4"
      aria-busy="true"
    >
      <USkeleton class="h-4 w-1/3" />
      <USkeleton class="h-5 w-3/4" />
      <USkeleton class="h-5 w-1/2" />
    </div>
    <div
      v-else-if="!data"
      role="alert"
      class="flex flex-col items-start gap-2 rounded-xl border border-default bg-default p-4 text-[13px] text-muted"
    >
      {{ $t('projects.timeline.loadError') }}
      <UButton
        color="neutral"
        variant="outline"
        size="sm"
        @click="refresh()"
      >
        {{ $t('projects.timeline.retry') }}
      </UButton>
    </div>
    <p
      v-else-if="!timeline.days.length && !start && !hasMore"
      class="rounded-xl border border-default bg-default p-4 text-[13px] text-muted"
    >
      {{ $t('projects.timeline.empty') }}
    </p>
    <div
      v-else
      class="rounded-xl border border-default bg-default pb-2"
    >
      <section
        v-for="group in timeline.days"
        :key="group.key"
        data-timeline-day
      >
        <h3 class="px-4 pt-3.5 pb-2.5 text-xs font-semibold text-dimmed">
          {{ day(group.entries[0]!.occurredAt) }}
        </h3>
        <ol :class="rail">
          <CardActivityEntry
            v-for="entry in group.entries"
            :key="entry.id"
            :actor="entry.actor"
            :agent="entry.agent"
            :icon="entry.icon"
            :tone="entry.tone"
            :keypath="entry.keypath"
            :params="entry.params"
            :count="entry.count"
            :people="entry.people"
            :datetime="entry.occurredAt"
            :time="time(entry.occurredAt)"
          >
            <template #subject>
              <ProjectsProjectTimelineSubject :subject="entry.subjects[0]" />
            </template>
            <template #cards>
              <template
                v-for="(subject, index) in entry.subjects"
                :key="index"
              >
                <span
                  v-if="index"
                  v-text="', '"
                />
                <ProjectsProjectTimelineSubject
                  :subject="subject"
                  short
                />
              </template>
            </template>
          </CardActivityEntry>
        </ol>
      </section>
      <div
        v-if="hasMore"
        class="px-4 py-2"
      >
        <UButton
          color="neutral"
          variant="outline"
          block
          :loading="loadingMore"
          @click="showEarlier"
        >
          {{ $t('projects.timeline.showEarlier') }}
        </UButton>
        <p
          v-if="moreFailed"
          role="alert"
          class="mt-2 text-[13px] text-muted"
        >
          {{ $t('projects.timeline.loadMoreError') }}
        </p>
      </div>
      <section
        v-if="start"
        data-timeline-start
      >
        <h3 class="px-4 pt-3.5 pb-2.5 text-xs font-semibold text-dimmed">
          {{ $t('projects.timeline.startOfProject') }}
        </h3>
        <ol :class="rail">
          <li class="flex items-center gap-3.5 text-[13px] text-muted">
            <span
              class="relative size-7 flex-none rounded-lg ring-[3px] ring-(--ui-bg) bg-celebration"
              aria-hidden="true"
            />
            <span class="min-w-0 flex-1 break-words">
              <b class="font-semibold text-highlighted">{{ start.actor }}</b>{{ ' ' }}<AgentBadge v-if="start.agent" />{{ ' ' }}
              <i18n-t
                keypath="projects.timeline.start"
                scope="global"
                tag="span"
              >
                <template #project>
                  <NuxtLink
                    :to="`/projects/${projectId}`"
                    class="text-highlighted underline decoration-(--ui-border) underline-offset-3 hover:decoration-current"
                  >
                    {{ start.name }}
                  </NuxtLink>
                </template>
                <template #prefix>
                  {{ start.prefix }}
                </template>
              </i18n-t>
            </span>
            <time
              class="text-xs whitespace-nowrap text-dimmed"
              :datetime="start.occurredAt"
            >{{ day(start.occurredAt) }}</time>
          </li>
        </ol>
      </section>
    </div>
  </section>
</template>
