<script setup lang="ts">
import type { EpicSummaryResponse } from '#shared/contracts/card'
import { useProjectStore } from '~/stores/project'

const props = defineProps<{ projectId: string }>()
const epicLink = useContextualCardLink()
const route = useRoute()
const store = useProjectStore()
const archive = useCardArchive()
const uid = useId()
const { t } = useI18n()
const showArchived = ref(false)
const endpoint = computed(() => `/api/v1/projects/${props.projectId}/epics`)
const { canEdit } = useProjectAccess()
const { data: epics, status, error, refresh } = useLazyFetch<EpicSummaryResponse[]>(endpoint, { query: computed(() => showArchived.value ? { archived: true } : {}) })
// Archiving or restoring an epic (here or on its page) changes which epics the list shows.
watch(() => store.activityVersion, () => void refresh())
watch(() => route.query.card, (_key, previousKey) => {
  if (previousKey) void refresh()
})

// A new epic comes from the "New epic" popover in the page header; show it, tint it briefly and announce it.
const created = useState<{ key: string, title: string, seq: number } | null>('project-epic-created', () => null)
const highlighted = ref<string>()
const announcement = ref('')
let highlightTimer: ReturnType<typeof setTimeout> | undefined

watch(created, async (epic) => {
  if (!epic) return
  await refresh()
  highlighted.value = epic.key
  announcement.value = t('projects.epics.created', { key: epic.key, title: epic.title })
  clearTimeout(highlightTimer)
  highlightTimer = setTimeout(() => {
    highlighted.value = undefined
  }, 2500)
})
onBeforeUnmount(() => clearTimeout(highlightTimer))

const expanded = ref<Record<string, boolean>>({})
const loadFailed = ref<Record<string, boolean>>({})

async function toggle(epic: EpicSummaryResponse) {
  const open = !expanded.value[epic.key]
  expanded.value = { ...expanded.value, [epic.key]: open }
  if (!open || store.details[epic.key]) return
  loadFailed.value = { ...loadFailed.value, [epic.key]: false }
  try {
    await store.loadCard(epic.key)
  } catch {
    loadFailed.value = { ...loadFailed.value, [epic.key]: true }
  }
}

// Once an epic's issues are loaded they are the live source (linking or changing an issue keeps them in step); until then the list's counts apply.
function progress(epic: EpicSummaryResponse) {
  const issues = store.details[epic.key]?.issues
  if (!issues) return epic
  return {
    issueCount: issues.length,
    doneCount: issues.filter(issue => issue.status === 'done').length,
    inProgressCount: issues.filter(issue => issue.status === 'in_progress').length
  }
}

const totalIssues = computed(() => (epics.value ?? []).reduce((sum, epic) => sum + progress(epic).issueCount, 0))
const panelId = (epic: EpicSummaryResponse) => `${uid}-${epic.id}-panel`
</script>

<template>
  <section
    class="mx-auto flex w-full max-w-[1040px] flex-col gap-4 px-0 pt-4 sm:px-2"
    aria-labelledby="project-epics-heading"
  >
    <div class="flex flex-wrap items-baseline justify-between gap-2">
      <h2
        id="project-epics-heading"
        class="text-base font-semibold text-highlighted"
      >
        {{ $t('projects.epics.summary', epics?.length ?? 0) }}
        <span
          v-if="epics?.length"
          class="font-normal text-dimmed"
          data-epics-summary
        >· {{ $t('projects.epics.linkedIssues', totalIssues) }}</span>
      </h2>
      <USwitch
        v-model="showArchived"
        :label="$t('projects.epics.showArchived')"
        data-epics-show-archived
      />
    </div>
    <p
      class="sr-only"
      role="status"
    >
      {{ announcement }}
    </p>
    <UAlert
      v-if="error"
      color="error"
      :description="$t('projects.epics.loadError')"
      role="alert"
    />
    <ul
      v-if="epics?.length"
      class="divide-y divide-default overflow-hidden rounded-xl border border-default bg-elevated"
      data-epic-list
    >
      <li
        v-for="epic in epics"
        :key="epic.id"
        :class="[expanded[epic.key] ? 'bg-accented' : '', highlighted === epic.key ? 'bg-tint' : '']"
        :data-epic="epic.key"
      >
        <button
          type="button"
          class="flex min-h-14 w-full cursor-pointer flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2 text-start text-sm text-highlighted hover:bg-accented focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
          :aria-expanded="Boolean(expanded[epic.key])"
          :aria-controls="expanded[epic.key] ? panelId(epic) : undefined"
          @click="toggle(epic)"
        >
          <span class="flex min-w-0 flex-[1_1_240px] items-center gap-2.5 font-medium">
            <UIcon
              :name="expanded[epic.key] ? 'i-tabler-chevron-down' : 'i-tabler-chevron-right'"
              class="size-3.5 shrink-0 text-dimmed"
              aria-hidden="true"
            />
            <span
              class="size-2.5 shrink-0 rounded-full"
              :style="{ backgroundColor: epicColor(epic.key) }"
              aria-hidden="true"
              data-epic-dot
            />
            <CardKey :card-key="epic.key" />
            <span class="min-w-0 break-words">{{ epic.title }}</span>
            <UBadge
              v-if="epic.archivedAt"
              color="neutral"
              variant="subtle"
              size="sm"
              data-epic-archived
            >{{ $t('projects.epics.archivedBadge') }}</UBadge>
            <span
              v-if="progress(epic).inProgressCount"
              class="shrink-0 text-xs font-medium text-progress"
              data-epic-in-progress
            >{{ $t('projects.epics.inProgress', { count: progress(epic).inProgressCount }) }}</span>
          </span>
          <CardAssigneeStack
            :assignees="epic.assignees"
            class="[--stack-ring:var(--ui-bg-elevated)]"
          />
          <span
            class="flex w-[280px] max-w-full items-center gap-3 text-xs tabular-nums text-muted"
            data-epic-progress
          >
            <span
              class="h-1.5 flex-1 overflow-hidden rounded-[3px] bg-track"
              role="img"
              :aria-label="$t('projects.epics.progressLabel', { done: progress(epic).doneCount, total: progress(epic).issueCount })"
            >
              <span
                class="block h-full rounded-[3px] transition-[width]"
                :style="{
                  width: `${progress(epic).issueCount ? progress(epic).doneCount / progress(epic).issueCount * 100 : 0}%`,
                  backgroundColor: epicColor(epic.key)
                }"
                data-epic-bar
              />
            </span>
            <span data-epic-count>{{ progress(epic).doneCount }}/{{ progress(epic).issueCount }}</span>
          </span>
        </button>
        <div
          v-if="expanded[epic.key]"
          :id="panelId(epic)"
          class="flex flex-col gap-3 px-4 pb-4 sm:ps-13"
          data-epic-panel
        >
          <UAlert
            v-if="loadFailed[epic.key]"
            color="error"
            :description="$t('projects.epics.issuesError')"
            role="alert"
          />
          <USkeleton
            v-else-if="!store.details[epic.key]"
            class="h-10 w-full"
            :aria-label="$t('projects.epics.loadingIssues')"
          />
          <template v-else>
            <div
              v-if="store.details[epic.key]?.description"
              class="max-w-[640px] [&_[data-card-description]]:!text-[13px]/[19.5px] [&_[data-card-description]]:!text-muted [&_[data-card-description]>:last-child]:!mb-0"
            >
              <CardDescription
                :markdown="store.details[epic.key]!.description!"
                :project-id="projectId"
              />
            </div>
            <CardEpicIssues
              :project-id="projectId"
              :epic-key="epic.key"
              :epic-type-id="epic.cardType?.id"
              :issues="store.details[epic.key]!.issues"
              embedded
              :read-only="Boolean(epic.archivedAt) || !canEdit"
            >
              <template #actions>
                <UButton
                  v-if="epic.archivedAt && canEdit"
                  icon="i-tabler-restore"
                  color="neutral"
                  variant="outline"
                  class="h-[30px] rounded-lg px-3 text-[13px] font-medium text-highlighted"
                  :loading="archive.pending.value"
                  :aria-label="$t('cards.detail.archive.restoreLabel', { key: epic.key })"
                  data-epic-restore
                  @click="archive.setArchived(epic.key, epic.title, false)"
                >
                  {{ $t('cards.detail.archive.restore') }}
                </UButton>
                <CardArchive
                  v-else-if="!epic.archivedAt && canEdit"
                  outline
                  :card-key="epic.key"
                  :title="epic.title"
                  :open-issues="progress(epic).issueCount - progress(epic).doneCount"
                />
                <UButton
                  :to="epicLink(epic.key)"
                  color="neutral"
                  variant="outline"
                  class="h-[30px] rounded-lg px-3 text-[13px] font-medium text-highlighted"
                  data-epic-open
                >
                  {{ $t('projects.epics.openEpic') }}
                </UButton>
              </template>
            </CardEpicIssues>
          </template>
        </div>
      </li>
    </ul>
    <USkeleton
      v-else-if="status === 'pending'"
      class="h-14 w-full"
    />
    <p
      v-else-if="!error"
      class="rounded-xl border border-dashed border-default px-4 py-6 text-center text-sm text-muted"
      data-epics-empty
    >
      {{ $t('projects.epics.empty') }}
    </p>
  </section>
</template>
