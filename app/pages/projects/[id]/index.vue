<script setup lang="ts">
import type { CardResponse, EpicSummaryResponse } from '#shared/contracts/card'
import type { ProjectDetailResponse } from '#shared/contracts/project'
import type { ProjectOverviewResponse } from '#shared/contracts/project-overview'
import { useProjectStore } from '~/stores/project'

const { canEdit } = useProjectAccess()
const route = useRoute()
const projectId = String(route.params.id)
const { data: project, error, refresh: refreshProject } = await useFetch<ProjectDetailResponse>(`/api/v1/projects/${projectId}`)

if (error.value) {
  throw createError({
    statusCode: error.value.statusCode === 404 ? 404 : 500,
    statusMessage: error.value.statusCode === 404 ? 'Project not found' : 'Unable to load project'
  })
}

if (!project.value) throw createError({ statusCode: 404, statusMessage: 'Project not found' })

const currentProject = project.value
const { t, locale } = useI18n()
useSeoMeta({ title: currentProject.name })
const breadcrumb = [
  { label: currentProject.name, to: `/projects/${currentProject.id}` },
  { label: t('projects.detail.overview') }
]

// The backlog list (every open issue, all sections) comes from the project store, shared with the backlog page.
// Pinia state is not sent to the client, so loading on the server would render content the client starts without.
const store = useProjectStore()
if (import.meta.client) void store.load(projectId).catch(() => undefined)
const { data: epics, status: epicsStatus, error: epicsError, refresh: refreshEpics } = useLazyFetch<EpicSummaryResponse[]>(`/api/v1/projects/${projectId}/epics`)

// Event-derived numbers (throughput, recently done, since when a card is in progress), in the user's time zone.
const timeZone = useTimeZone()
const { data: overview, status: overviewStatus } = useFetch<ProjectOverviewResponse>(`/api/v1/projects/${projectId}/overview`, {
  lazy: true,
  server: false,
  query: { tz: timeZone }
})
const overviewFailed = computed(() => overviewStatus.value === 'error')
const overviewPending = computed(() => !overview.value && !overviewFailed.value)

const DAY = 86_400_000
const STUCK_AFTER = 5 * DAY
// Evaluated on the client only: everything that uses it waits for the overview, which is not fetched on the server.
const now = Date.now()

// A card without a status event (seeded or imported) has been in progress since its last update.
const inProgress = computed(() => store.cards
  .filter(card => card.status === 'in_progress')
  .map((card) => {
    const elapsed = overview.value || overviewFailed.value ? now - Date.parse(overview.value?.inProgressSince[card.key] ?? card.updatedAt) : undefined
    return { card, elapsed, stuck: elapsed !== undefined && elapsed > STUCK_AFTER }
  })
  // Stuck cards first, longest first; the rest by rank.
  .toSorted((a, b) => Number(b.stuck) - Number(a.stuck) || (a.stuck ? b.elapsed! - a.elapsed! : a.card.rank - b.card.rank)))
const stuckCount = computed(() => inProgress.value.filter(row => row.stuck).length)
const ageLabel = (elapsed: number) => elapsed < DAY ? t('projects.overview.today') : t('projects.overview.days', { count: Math.floor(elapsed / DAY) }, Math.floor(elapsed / DAY))

// Every stored section in stored order; the warning watches the section that feeds the board.
const backlogHealth = computed(() => store.sections.map(({ key, name }) => ({
  section: key,
  name,
  count: store.cards.filter(card => card.backlogSection === key).length
})))
const LOW_READY = 3
const feedSection = computed(() => backlogHealth.value.find(({ section }) => section === store.pinnedSectionKey))
const feedLow = computed(() => !!feedSection.value && feedSection.value.count < LOW_READY)

const weeks = computed(() => overview.value?.throughput ?? [])
const thisWeek = computed(() => weeks.value.at(-1)?.done ?? 0)
const weekDelta = computed(() => thisWeek.value - (weeks.value.at(-2)?.done ?? 0))
const CHART_HEIGHT = 36
const bars = computed(() => {
  const max = Math.max(1, ...weeks.value.map(week => week.done))
  return weeks.value.map((week, index) => {
    const height = Math.max(2, Math.round(week.done / max * CHART_HEIGHT))
    return { x: index * 20, y: CHART_HEIGHT - height, height, current: index === weeks.value.length - 1 }
  })
})
const chartLabel = computed(() => t('projects.overview.throughput.chart', {
  weeks: weeks.value.slice(0, -1).map(week => week.done).join(', '),
  current: thisWeek.value
}))

const dayOf = (iso: string) => dayKey(iso, timeZone.value)
const todayKey = computed(() => dayOf(new Date(now).toISOString()))
const yesterdayKey = computed(() => new Date(Date.parse(`${todayKey.value}T00:00:00Z`) - DAY).toISOString().slice(0, 10))
function doneDay(iso: string) {
  const key = dayOf(iso)
  if (key === todayKey.value) return t('projects.overview.today')
  return key === yesterdayKey.value ? t('projects.overview.yesterday') : formatDate(iso, locale.value, timeZone.value)
}
// The first card of the section that feeds the board by rank that is not already in flight.
const nextReady = computed(() => store.cards
  .filter(card => card.backlogSection === store.pinnedSectionKey && card.status !== 'in_progress')
  .toSorted((a, b) => a.rank - b.rank)[0])
// Only unfinished epics get a tile (an epic without issues is unfinished), in the epics page order.
const EPIC_TILES = 8
const unfinishedEpics = computed(() => (epics.value ?? []).filter(epic =>
  epic.status !== 'done' && (epic.issueCount === 0 || epic.doneCount < epic.issueCount)))
const shownEpics = computed(() => unfinishedEpics.value.slice(0, EPIC_TILES))
const counts = computed(() => t('projects.overview.counts', {
  open: project.value!.openIssues,
  inProgress: project.value!.inProgressIssues,
  done: project.value!.doneIssues
}))
const backlogPending = computed(() => !store.loaded && !store.error)

async function addCreatedCard(card: CardResponse) {
  store.upsertCard(card)
  await Promise.all([store.refresh(), refreshProject(), refreshEpics()])
}
</script>

<template>
  <AppPage
    :breadcrumb="breadcrumb"
  >
    <template #actions>
      <ProjectsProjectNewIssue
        v-if="canEdit"
        :project-id="currentProject.id"
        @created="addCreatedCard"
      />
    </template>
    <h1 class="sr-only">
      {{ currentProject.name }}
    </h1>
    <UContainer
      class="max-w-[1200px] pt-7 pb-14"
      data-overview-grid
    >
      <p
        data-area="counts"
        class="text-[13px] text-muted"
        data-overview-counts
      >
        {{ counts }}
      </p>

      <section
        aria-labelledby="overview-throughput-heading"
        data-area="throughput"
        class="flex items-center gap-x-6 gap-y-3 rounded-xl border border-default bg-default px-4.5 py-3.5 max-sm:flex-wrap"
        data-overview-throughput
      >
        <div class="flex min-w-0 flex-1 flex-col gap-0.5 max-sm:basis-full">
          <h2
            id="overview-throughput-heading"
            class="text-xs font-semibold text-dimmed"
          >
            {{ $t('projects.overview.throughput.heading') }}
          </h2>
          <USkeleton
            v-if="overviewPending"
            class="h-6 w-56 max-w-full"
            aria-busy="true"
          />
          <p
            v-else-if="overviewFailed"
            class="text-[13px] text-muted"
          >
            {{ $t('projects.overview.overviewError') }}
          </p>
          <p
            v-else
            class="text-[15px] text-muted"
            data-throughput-summary
          >
            <b class="text-lg font-semibold text-highlighted">{{ $t('projects.overview.throughput.done', { count: thisWeek }) }}</b>
            ·
            <span
              v-if="weekDelta"
              class="whitespace-nowrap"
            >
              <svg
                aria-hidden="true"
                width="12"
                height="12"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2.5"
                stroke-linecap="round"
                stroke-linejoin="round"
                class="inline align-[-1px]"
              ><path :d="weekDelta > 0 ? 'M12 19V5M5 12l7-7 7 7' : 'M12 5v14M5 12l7 7 7-7'" /></svg>
              {{ $t(weekDelta > 0 ? 'projects.overview.throughput.up' : 'projects.overview.throughput.down', { count: Math.abs(weekDelta) }) }}
            </span>
            <span v-else>{{ $t('projects.overview.throughput.same') }}</span>
          </p>
        </div>
        <div
          v-if="weeks.length"
          class="flex flex-col items-end gap-1"
        >
          <svg
            role="img"
            :aria-label="chartLabel"
            width="154"
            height="36"
            viewBox="0 0 154 36"
            class="text-primary"
            data-throughput-chart
          >
            <rect
              v-for="bar in bars"
              :key="bar.x"
              :x="bar.x"
              :y="bar.y"
              width="14"
              :height="bar.height"
              rx="2"
              fill="currentColor"
              :opacity="bar.current ? 1 : 0.35"
            />
          </svg>
          <span
            aria-hidden="true"
            class="text-[11px] text-dimmed"
          >{{ $t('projects.overview.throughput.last8') }}</span>
        </div>
      </section>

      <section
        aria-labelledby="overview-epics-heading"
        data-area="epics"
        class="flex flex-col gap-3"
        data-overview-epics
      >
        <div class="flex items-baseline justify-between gap-3">
          <h2
            id="overview-epics-heading"
            class="text-[15px] font-semibold text-highlighted"
          >
            {{ $t('projects.overview.epicProgress') }}
          </h2>
          <NuxtLink
            :to="`/projects/${currentProject.id}/epics`"
            class="text-[13px] text-primary hover:text-highlighted"
          >
            {{ unfinishedEpics.length > EPIC_TILES ? $t('projects.overview.allEpicsMore', { count: unfinishedEpics.length }) : $t('projects.overview.allEpics') }}
          </NuxtLink>
        </div>
        <UAlert
          v-if="epicsError"
          color="error"
          :description="$t('projects.overview.epicsError')"
          role="alert"
        />
        <ul
          v-else-if="shownEpics.length"
          class="grid grid-cols-[repeat(auto-fit,minmax(min(250px,100%),1fr))] gap-2.5"
        >
          <li
            v-for="epic in shownEpics"
            :key="epic.id"
            :data-overview-epic="epic.key"
          >
            <NuxtLink
              :to="`/projects/${currentProject.id}/epics`"
              class="flex flex-col gap-2 rounded-[10px] border border-default bg-default p-3 text-[13px] text-highlighted hover:bg-elevated"
            >
              <span class="flex items-center gap-2">
                <span
                  class="size-2 shrink-0 rounded-full"
                  :style="{ backgroundColor: epicColor(epic.key) }"
                  aria-hidden="true"
                  data-epic-dot
                />
                <span class="min-w-0 flex-1 break-words">{{ epic.title }}</span>
                <span
                  class="text-xs font-medium whitespace-nowrap tabular-nums text-dimmed"
                  data-epic-count
                >{{ epic.doneCount }}/{{ epic.issueCount }}</span>
              </span>
              <span
                class="h-1 overflow-hidden rounded-[2px] bg-track"
                role="img"
                :aria-label="$t('projects.epics.progressLabel', { done: epic.doneCount, total: epic.issueCount })"
              >
                <span
                  class="block h-full"
                  :style="{
                    width: `${epic.issueCount ? epic.doneCount / epic.issueCount * 100 : 0}%`,
                    backgroundColor: epicColor(epic.key)
                  }"
                />
              </span>
            </NuxtLink>
          </li>
        </ul>
        <p
          v-else-if="epicsStatus !== 'pending'"
          class="text-[13px] text-muted"
        >
          {{ $t(epics?.length ? 'projects.overview.epicsDone' : 'projects.overview.noEpics') }}
        </p>
      </section>

      <ProjectsProjectTimeline
        :project-id="currentProject.id"
        data-area="timeline"
        class="min-w-0"
      />

      <section
        aria-labelledby="overview-health-heading"
        data-area="health"
        class="flex flex-col gap-3"
        data-overview-health
      >
        <div class="flex items-baseline justify-between gap-3">
          <h2
            id="overview-health-heading"
            class="text-[15px] font-semibold text-highlighted"
          >
            {{ $t('projects.overview.backlogHealth.heading') }}
          </h2>
          <NuxtLink
            :to="`/projects/${currentProject.id}/backlog`"
            class="text-[13px] text-primary hover:text-highlighted"
          >
            {{ $t('projects.overview.backlogHealth.backlog') }}
          </NuxtLink>
        </div>
        <UAlert
          v-if="store.error"
          color="error"
          :description="$t('projects.overview.inProgressError')"
          role="alert"
        />
        <USkeleton
          v-else-if="backlogPending"
          class="h-24 w-full"
          aria-busy="true"
        />
        <div
          v-else
          class="flex flex-col gap-2.5 rounded-xl border border-default bg-default p-3"
        >
          <div class="grid grid-cols-3 gap-2">
            <NuxtLink
              v-for="{ section, name, count } in backlogHealth"
              :key="section"
              :to="`/projects/${currentProject.id}/backlog`"
              class="flex min-w-0 flex-col gap-0.5 rounded-[10px] bg-elevated px-3 py-2.5 text-highlighted hover:bg-accented"
              :data-health="section"
            >
              <span
                class="flex items-center gap-1.5 text-xl leading-7 font-semibold tabular-nums"
                :class="section === store.pinnedSectionKey && count < LOW_READY ? 'text-warning' : ''"
              >{{ count }}<UIcon
                v-if="section === store.pinnedSectionKey && count < LOW_READY"
                name="i-tabler-alert-triangle"
                class="size-4"
                aria-hidden="true"
                data-health-low-icon
              /></span>
              <span class="text-xs text-muted">
                {{ name }}<span
                  v-if="section === store.pinnedSectionKey && count < LOW_READY"
                  class="sr-only"
                >, {{ $t('projects.overview.backlogHealth.runningLow') }}</span>
              </span>
            </NuxtLink>
          </div>
          <p
            v-if="feedLow"
            class="flex items-start gap-2 rounded-lg bg-warning/10 px-2.5 py-2 text-[13px] text-highlighted"
            data-health-low
          >
            <svg
              aria-hidden="true"
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke-width="2.4"
              stroke-linecap="round"
              class="mt-[3px] flex-none stroke-warning"
            ><circle
              cx="12"
              cy="12"
              r="9"
            /><path d="M12 8v5M12 16.5v.01" /></svg>
            <i18n-t
              keypath="projects.overview.backlogHealth.lowReady"
              scope="global"
              tag="span"
            >
              <template #section>
                {{ feedSection?.name }}
              </template>
              <template #count>
                {{ feedSection?.count }}
              </template>
              <template #link>
                <NuxtLink
                  :to="`/projects/${currentProject.id}/backlog`"
                  class="text-primary underline hover:text-highlighted"
                >
                  {{ $t('projects.overview.backlogHealth.refineMore') }}
                </NuxtLink>
              </template>
            </i18n-t>
          </p>
        </div>
      </section>

      <aside
        aria-labelledby="overview-progress-heading"
        data-area="progress"
        class="flex min-w-0 flex-col gap-3"
        data-overview-in-progress
      >
        <div class="flex items-baseline justify-between gap-3">
          <h2
            id="overview-progress-heading"
            class="text-[15px] font-semibold text-highlighted"
          >
            {{ $t('projects.overview.inProgress') }}
          </h2>
          <span
            v-if="stuckCount"
            class="text-xs text-dimmed"
            data-overview-stuck-summary
          >{{ $t('projects.overview.stuckSummary', { cards: $t('projects.overview.cards', { count: inProgress.length }, inProgress.length), stuck: stuckCount }) }}</span>
        </div>
        <UAlert
          v-if="store.error"
          color="error"
          :description="$t('projects.overview.inProgressError')"
          role="alert"
        />
        <USkeleton
          v-else-if="backlogPending"
          class="h-20 w-full"
          aria-busy="true"
        />
        <template v-else>
          <p
            v-if="!inProgress.length"
            class="text-[13px] text-muted"
            data-overview-nothing
          >
            {{ $t('projects.overview.nothingInProgress') }}
          </p>
          <NuxtLink
            v-for="{ card, elapsed, stuck } in inProgress"
            :key="card.id"
            :to="`/cards/${card.key}`"
            class="flex flex-col gap-2 rounded-xl border border-default bg-default p-3.5 text-highlighted hover:bg-elevated"
            :data-stuck="stuck || undefined"
            data-overview-card
          >
            <span class="flex items-center justify-between gap-2">
              <CardKey :card-key="card.key" />
              <span
                v-if="elapsed !== undefined"
                class="inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap"
                :class="stuck ? 'h-[22px] rounded-full bg-warning/10 px-2 text-warning' : 'text-dimmed'"
                data-overview-age
              >
                <svg
                  v-if="stuck"
                  aria-hidden="true"
                  width="12"
                  height="12"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2.4"
                  stroke-linecap="round"
                ><circle
                  cx="12"
                  cy="12"
                  r="9"
                /><path d="M12 7v5l3 2" /></svg>
                {{ stuck ? $t('projects.overview.inProgressFor', { age: ageLabel(elapsed) }) : ageLabel(elapsed) }}
              </span>
            </span>
            <span class="font-medium break-words">{{ card.title }}</span>
            <span
              v-if="card.epic"
              class="flex items-center gap-1.5 text-xs text-muted"
            >
              <span
                class="size-2 shrink-0 rounded-full"
                :style="{ backgroundColor: epicColor(card.epic.key) }"
                aria-hidden="true"
              />
              {{ card.epic.title }}
            </span>
          </NuxtLink>
          <p
            v-if="inProgress.length === 1"
            class="text-[13px] text-dimmed"
            data-overview-one-card
          >
            {{ $t('projects.overview.onlyOne') }}
            <i18n-t
              v-if="nextReady"
              keypath="projects.overview.nextInReady"
              scope="global"
            >
              <template #card>
                <NuxtLink
                  :to="`/cards/${nextReady.key}`"
                  class="text-primary underline underline-offset-2 hover:text-highlighted"
                  data-overview-next
                >
                  {{ nextReady.key }} {{ nextReady.title }}
                </NuxtLink>
              </template>
            </i18n-t>
          </p>
        </template>
      </aside>

      <section
        aria-labelledby="overview-done-heading"
        data-area="done"
        class="flex flex-col gap-3"
        data-overview-done
      >
        <div class="flex items-baseline justify-between gap-3">
          <h2
            id="overview-done-heading"
            class="text-[15px] font-semibold text-highlighted"
          >
            {{ $t('projects.overview.recentlyDone.heading') }}
          </h2>
          <NuxtLink
            :to="`/projects/${currentProject.id}/board`"
            class="text-[13px] text-primary hover:text-highlighted"
          >
            {{ $t('projects.overview.recentlyDone.board') }}
          </NuxtLink>
        </div>
        <USkeleton
          v-if="overviewPending"
          class="h-20 w-full"
          aria-busy="true"
        />
        <p
          v-else-if="overviewFailed"
          class="text-[13px] text-muted"
        >
          {{ $t('projects.overview.overviewError') }}
        </p>
        <p
          v-else-if="!overview?.recentlyDone.length"
          class="text-[13px] text-muted"
        >
          {{ $t('projects.overview.recentlyDone.empty') }}
        </p>
        <ol
          v-else
          class="rounded-xl border border-default bg-default py-1"
        >
          <li
            v-for="done in overview.recentlyDone"
            :key="done.key"
            class="border-t border-default first:border-t-0"
            data-overview-done-card
          >
            <NuxtLink
              :to="`/cards/${done.key}`"
              class="flex h-10 items-center gap-2.5 px-3.5 text-[13px] text-highlighted hover:bg-elevated"
            >
              <span
                class="size-2 shrink-0 rounded-full"
                :style="{ backgroundColor: done.epic ? epicColor(done.epic.key) : 'var(--ui-border-accented)' }"
                aria-hidden="true"
              />
              <span
                v-if="done.epic"
                class="sr-only"
              >{{ done.epic.title }}: </span>
              <CardKey :card-key="done.key" />
              <span class="min-w-0 flex-1 truncate">{{ done.title }}</span>
              <span class="text-xs whitespace-nowrap text-dimmed">{{ doneDay(done.doneAt) }}</span>
            </NuxtLink>
          </li>
        </ol>
      </section>
    </UContainer>
  </AppPage>
</template>

<style scoped>
/* Phones and tablets: counts, throughput, backlog health, in progress, epics, recently done, timeline. */
[data-overview-grid] {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  grid-template-areas: 'counts' 'throughput' 'health' 'progress' 'epics' 'done' 'timeline';
  gap: calc(var(--spacing) * 7);
  align-items: start;
}
[data-area="counts"] { grid-area: counts; }
[data-area="throughput"] { grid-area: throughput; }
[data-area="health"] { grid-area: health; }
[data-area="progress"] { grid-area: progress; }
[data-area="epics"] { grid-area: epics; }
[data-area="done"] { grid-area: done; }
[data-area="timeline"] { grid-area: timeline; }

/* Wide: the timeline on the left spans the right column, which stacks health, in progress and done. The last row
   takes the height the timeline adds, so the gaps between the right-hand blocks stay put. */
@media (min-width: 1024px) {
  [data-overview-grid] {
    grid-template-columns: minmax(0, 1fr) minmax(300px, 380px);
    grid-template-rows: auto auto auto auto auto auto 1fr;
    grid-template-areas: 'counts counts' 'throughput throughput' 'epics epics' 'timeline health' 'timeline progress' 'timeline done' 'timeline .';
  }
}
</style>
