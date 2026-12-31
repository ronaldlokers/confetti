<script setup lang="ts">
import type { DropdownMenuItem } from '@nuxt/ui'

import { CARD_STATUSES } from '#shared/constants/card'
import { useProjectStore } from '~/stores/project'
import { BACKLOG_SORTS, filterBacklogSections, matchesBacklogSearch, sortBacklogSections } from '~/utils/backlog'
import type { BacklogSort } from '~/utils/backlog'

const { canEdit } = useProjectAccess()
const props = defineProps<{ projectId: string }>()
const emit = defineEmits<{ select: [cardKey: string] }>()
const epicLink = useContextualCardLink()
const selectedCardKey = ref<string>()
const route = useRoute()
// The card whose panel is open right now; clicking its title edits it instead of reopening it.
const openCardKey = computed(() => typeof route.query.card === 'string' ? route.query.card : undefined)
const {
  addCreatedCard,
  backlogColumns,
  backlogError,
  backlogLoading,
  backlogRowStyle,
  boundaryDrag,
  cardsBySection,
  cancelKeyboardMoveOnBlur,
  cancelTitleEditing,
  dropCard,
  canStepSection,
  dropSection,
  isPinnedSection,
  dropTableCard,
  draggedSectionKey,
  finishDragging,
  finishSectionDrag,
  movingSection,
  overSection,
  sectionDropTarget,
  startSectionDrag,
  stepSection,
  handleBoundaryKeydown,
  handleRowKeydown,
  keyboardHint,
  keyboardMove,
  editingTitle,
  editingTitleCardKey,
  isBoundaryPreviewEnd,
  isBoundaryPreviewLine,
  isDropTarget,
  boundaryLabel,
  sectionLabel,
  sectionOrder,
  saveTitle,
  showDropTarget,
  startBoundaryDrag,
  startDragging,
  startTitleEditing,
  statusItems,
  tableDropTarget,
  updatingCardKey
} = useProjectBacklog(props.projectId)

// Sections are collapsed by key; the header (with its rename field and menu) lives outside the collapsible.
const collapsed = ref(new Set<string>())
const isOpen = (section: string) => !collapsed.value.has(section)
function toggleSection(section: string) {
  const next = new Set(collapsed.value)
  if (!next.delete(section)) next.add(section)
  collapsed.value = next
}

const { t, locale } = useI18n()
const toast = useToast()
const projectStore = useProjectStore()
const estimates = useProjectEstimates(() => props.projectId)
// Sprint controls exist only in sprint mode; a kanban project sees none of them, whatever type its sections have.
const sprintMode = computed(() => projectStore.mode === 'sprints')
const nextSprint = computed(() => projectStore.activeSprint && projectStore.sections.find(item => item.sprintState === 'planned')?.key)
const search = ref('')
const searchInput = ref<HTMLInputElement>()
// Filtering is client-side and instant over the loaded cards, so there is no debounce. It never touches ranks.
const query = computed(() => search.value.trim())
// Labels, epics and statuses filter the same loaded cards; the server query can filter too, for API clients.
const cardFilter = useCardFilters(props.projectId, 'backlog')
// The backlog holds no done cards, so done is no filter here.
const backlogStatuses = CARD_STATUSES.filter(status => status !== 'done')
const filtering = computed(() => !!query.value || cardFilter.active.value)
// A view sort in the URL (`?sort=`); manual rank is the default and the only order that can be dragged.
const router = useRouter()
const sort = computed<BacklogSort>(() => BACKLOG_SORTS.find(value => value === route.query.sort) ?? 'rank')
const setSort = (value: BacklogSort) => router.replace({ query: { ...route.query, sort: value === 'rank' ? undefined : value } })
const sortItems = computed<DropdownMenuItem[]>(() => BACKLOG_SORTS.map(value => ({
  label: t(`cards.backlog.sort.${value}`),
  type: 'checkbox' as const,
  checked: sort.value === value,
  onSelect: () => void setSort(value)
})))
// Search, filters or a sort other than rank lock reordering: the rows shown are not the stored order.
const reorderLocked = computed(() => filtering.value || sort.value !== 'rank')
// Every key takes the width of the longest one, so titles line up across sections however long the numbers get.
const cardAssignees = computed(() => Object.values(cardsBySection.value).flat().flatMap(card => card.assignees ?? []))
const longestKey = computed(() => Object.values(cardsBySection.value).flat()
  .reduce((longest, card) => card.key.length > longest.length ? card.key : longest, ''))
const reorderReason = computed(() => t(query.value ? 'cards.backlog.search.reorderReason' : cardFilter.active.value ? 'cards.filters.reorderReason' : 'cards.backlog.sort.reorderReason'))
const visibleCards = computed(() => {
  const searched = filterBacklogSections(cardsBySection.value, query.value)
  const filtered = cardFilter.active.value
    ? Object.fromEntries(Object.entries(searched).map(([section, cards]) => [section, cards.filter(cardFilter.matches)]))
    : searched
  return sortBacklogSections(filtered, sort.value)
})
const count = (sections: Record<string, unknown[]>) => Object.values(sections).reduce((sum, items) => sum + items.length, 0)
const matchCount = computed(() => count(visibleCards.value))
const totalCount = computed(() => count(cardsBySection.value))
// While filters are set, a section without a matching card is hidden.
const showSection = (section: string) => !cardFilter.active.value || !!visibleCards.value[section]?.length
// A card created here while filtering that the search or filters would hide clears them, so it does not vanish.
// Cards that others create leave them alone.
watch(() => projectStore.createdCardKey, async (key) => {
  if (!filtering.value) return
  // Field filters need the server's answer for the new card.
  if (cardFilter.fieldFilters.value.length) await cardFilter.refreshMatches()
  const created = Object.values(cardsBySection.value).flat().find(card => card.key === key)
  if (!created) return
  if (!matchesBacklogSearch(created, query.value)) search.value = ''
  if (!cardFilter.matches(created)) void cardFilter.clear()
})
function focusSearch() {
  searchInput.value?.focus()
}
defineExpose({ focusSearch })
const shortcuts = useCharacterShortcut('/', focusSearch)
const sectionOf = (key: string) => projectStore.sections.find(item => item.key === key)
// The backlog omits done cards. Use the board for the full sprint count and completion dialog.
watch(() => [projectStore.activeSprint?.key, projectStore.boardLoaded], () => {
  if (projectStore.activeSprint && !projectStore.boardLoaded) void projectStore.loadBoard(props.projectId).catch(() => undefined)
}, { immediate: true })
const isPlannedSprint = (key: string) => sprintMode.value && sectionOf(key)?.sprintState === 'planned'
async function changeType(key: string, type: 'list' | 'sprint') {
  try {
    await projectStore.changeSectionType(props.projectId, key, type)
  } catch {
    toast.add({ title: t('cards.backlog.sections.typeError.title'), description: t('cards.backlog.sections.typeError.description'), color: 'error' })
  }
}
const renamingKey = ref<string>()
useLiveHold(() => !!renamingKey.value)
const deletingKey = ref<string>()
let deletingIndex = -1
const canDeleteSection = (section: string) => section !== 'inbox' && !isPinnedSection(section)
// A list can become a planned sprint (not Inbox: visible but disabled, with the reason), and a planned sprint a list.
const typeItems = (section: string): DropdownMenuItem[] => {
  if (!sprintMode.value) return []
  if (isPinnedSection(section)) {
    return [{ label: t('cards.backlog.sections.makeList'), disabled: true, description: t('sprint.activeReason') }]
  }
  if (isPlannedSprint(section)) {
    return [{ label: t('cards.backlog.sections.makeList'), icon: 'i-tabler-list', onSelect: () => changeType(section, 'list') }]
  }
  const blocked = section === 'inbox'
  return [{
    label: t('cards.backlog.sections.makeSprint'),
    icon: 'i-tabler-flag',
    disabled: blocked,
    ui: blocked ? { item: 'data-disabled:opacity-100', itemLabel: 'opacity-40', itemLeadingIcon: 'opacity-40' } : undefined,
    description: blocked ? t('cards.backlog.sections.sprintInboxReason') : undefined,
    onSelect: () => changeType(section, 'sprint')
  }]
}
const sectionMenu = (section: string): DropdownMenuItem[][] => [[{
  label: t('cards.backlog.sections.rename'),
  icon: 'i-tabler-pencil',
  onSelect: () => {
    renamingKey.value = section
  }
}], [{
  label: t('cards.backlog.sections.moveUp'),
  icon: 'i-tabler-arrow-up',
  disabled: !canStepSection(section, -1) || movingSection.value || reorderLocked.value,
  description: reorderLocked.value ? reorderReason.value : undefined,
  onSelect: () => stepSection(section, -1)
}, {
  label: t('cards.backlog.sections.moveDown'),
  icon: 'i-tabler-arrow-down',
  disabled: !canStepSection(section, 1) || movingSection.value || reorderLocked.value,
  description: reorderLocked.value ? reorderReason.value : undefined,
  onSelect: () => stepSection(section, 1)
}, ...typeItems(section)], [{
  label: t('cards.backlog.sections.delete'),
  icon: 'i-tabler-trash',
  color: 'error',
  // Not allowed stays visible and disabled, with the reason as the item's description.
  disabled: !canDeleteSection(section),
  // The reason stays at full strength: only the label and icon fade like other disabled items.
  ui: canDeleteSection(section) ? undefined : { item: 'data-disabled:opacity-100', itemLabel: 'opacity-40', itemLeadingIcon: 'opacity-40' },
  description: section === 'inbox'
    ? t('cards.backlog.sections.deleteInboxReason')
    : isPinnedSection(section) ? t('cards.backlog.sections.deleteBoardReason') : undefined,
  onSelect: () => {
    deletingIndex = sectionOrder.value.indexOf(section)
    deletingKey.value = section
  }
}]]
// The menu gives focus back to its button as it closes; while renaming it goes to the name field instead.
const keepFocusWhenRenaming = (event: Event) => {
  if (deletingKey.value) return event.preventDefault()
  if (!renamingKey.value) return
  event.preventDefault()
  const field = document.querySelector<HTMLInputElement>('[data-section-rename] input')
  field?.focus()
  field?.select()
}
async function finishRename(section: string) {
  renamingKey.value = undefined
  await nextTick()
  document.querySelector<HTMLElement>(`[data-section-actions="${section}"]`)?.focus()
}

// After the dialog: back to the menu button of the section (or, once deleted, of the one that took its place).
async function finishDelete(deletedKey: string | undefined) {
  const key = deletingKey.value
  deletingKey.value = undefined
  await nextTick()
  const next = deletedKey ? sectionOrder.value[deletingIndex] ?? sectionOrder.value[deletingIndex - 1] : key
  const target = (next && document.querySelector<HTMLElement>(`[data-section-actions="${next}"]`))
    || document.querySelector<HTMLElement>('[data-add-section]')
  target?.focus()
}

function isDraggingBoundary(upper: string, lower?: string) {
  return boundaryDrag.value?.fromSection === upper && boundaryDrag.value.toSection === lower
}

function selectRow(cardKey: string) {
  selectedCardKey.value = cardKey
}

function openCard(cardKey: string) {
  selectRow(cardKey)
  emit('select', cardKey)
}

function handleOutsideEdit(event: MouseEvent) {
  if (!editingTitleCardKey.value) return

  const target = event.target
  if (target instanceof Element
    && target.closest('[data-card-row]')?.getAttribute('data-card-row') === editingTitleCardKey.value) {
    return
  }

  cancelTitleEditing(false)
}

onMounted(() => document.addEventListener('pointerdown', handleOutsideEdit))
onBeforeUnmount(() => document.removeEventListener('pointerdown', handleOutsideEdit))
</script>

<template>
  <section :class="{ 'max-md:pb-16': sprintMode }">
    <p
      class="sr-only"
      role="status"
      aria-live="polite"
      aria-atomic="true"
      data-search-announcer
    >
      {{ filtering && !backlogLoading ? $t('cards.backlog.search.count', matchCount) : '' }}
    </p>
    <p
      id="backlog-search-reason"
      class="sr-only"
    >
      {{ reorderReason }}
    </p>
    <p
      id="backlog-reorder-hint"
      class="sr-only"
    >
      {{ $t('cards.backlog.reorderHint') }}
    </p>
    <p
      id="backlog-boundary-hint"
      class="sr-only"
    >
      {{ $t('cards.backlog.moveBoundaryHint') }}
    </p>
    <div
      role="status"
      aria-live="assertive"
      aria-atomic="true"
      :class="keyboardHint ? 'mb-2' : 'sr-only'"
    >
      <p
        v-if="keyboardHint"
        id="backlog-keyboard-hint"
        class="m-0 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-[10px] border border-primary bg-tint px-3.5 py-2.5 text-[13px]"
        data-keyboard-hint
      >
        <strong class="font-semibold text-highlighted">{{ keyboardHint }}</strong>
        <span
          v-if="keyboardMove"
          class="flex flex-wrap items-center gap-1.5 text-muted"
        >
          <UKbd value="↑" />
          <UKbd value="↓" />
          {{ $t('cards.backlog.keyboard.toMove') }} ·
          <UKbd value="Enter" />
          {{ $t('cards.backlog.keyboard.toDrop') }} ·
          <UKbd value="Esc" />
          {{ $t('cards.backlog.keyboard.toCancel') }}
        </span>
      </p>
    </div>
    <div
      class="flex flex-wrap items-center justify-end gap-3"
      :class="sprintMode ? 'mb-3 -mt-2 md:mt-0 md:mb-4' : 'mb-3'"
    >
      <ProjectsProjectViewSwitcher
        :project-id="projectId"
        class="max-md:w-full"
      />
      <label
        class="flex h-11 min-w-0 flex-1 items-center gap-2.5 rounded-[9px] border border-default bg-elevated px-2.5 text-[13px] text-dimmed focus-within:border-primary focus-within:ring-1 focus-within:ring-primary md:h-[34px] md:max-w-80"
      >
        <UIcon
          name="i-tabler-search"
          class="size-3.5 shrink-0"
        />
        <input
          ref="searchInput"
          v-model="search"
          type="search"
          :aria-label="$t('cards.backlog.search.label')"
          :placeholder="$t('sprint.search')"
          :aria-keyshortcuts="shortcuts ? '/' : undefined"
          class="min-w-0 flex-1 text-highlighted outline-none placeholder:text-dimmed [&::-webkit-search-cancel-button]:hidden"
          data-backlog-search
          @keydown.esc="search = ''"
        >
        <button
          v-if="search"
          type="button"
          :aria-label="$t('cards.backlog.search.clear')"
          class="grid size-6 shrink-0 cursor-pointer place-items-center rounded text-muted hover:text-highlighted focus-visible:outline-2 focus-visible:outline-primary"
          data-backlog-search-clear
          @click="search = ''; focusSearch()"
        >
          <UIcon
            name="i-tabler-x"
            class="size-3.5"
            aria-hidden="true"
          />
        </button>
        <UKbd
          v-else-if="shortcuts"
          value="/"
          class="hidden md:inline-flex"
          aria-hidden="true"
        />
      </label>
      <ProjectsProjectCardFilter
        :project-id="projectId"
        :statuses="backlogStatuses"
        :assignees="cardAssignees"
      />
      <UDropdownMenu
        :items="sortItems"
        :content="{ align: 'start' }"
      >
        <UButton
          icon="i-tabler-arrows-sort"
          color="neutral"
          variant="outline"
          class="me-auto h-11 shrink-0 rounded-[9px] text-[13px] text-highlighted md:h-[34px]"
          :class="sort !== 'rank' && 'border-primary bg-tint ring-primary'"
          :aria-label="$t('cards.backlog.sort.button', { sort: $t(`cards.backlog.sort.${sort}`) })"
          data-backlog-sort
        >
          <span class="max-md:sr-only">{{ sort === 'rank' ? $t('cards.backlog.sort.label') : $t(`cards.backlog.sort.${sort}`) }}</span>
        </UButton>
      </UDropdownMenu>
      <UButton
        v-if="sprintMode || projectStore.hasPastSprints"
        :to="`/projects/${projectId}/past-sprints`"
        icon="i-tabler-history"
        color="neutral"
        variant="ghost"
        class="h-11 shrink-0 rounded-[9px] text-[13px] text-highlighted hover:bg-tint md:h-[34px]"
        data-past-sprints-link
      >
        <span :class="{ 'max-md:sr-only': sprintMode }">{{ $t('sprint.history') }}</span>
      </UButton>
      <ProjectsProjectSectionAdd
        v-if="canEdit"
        :project-id="props.projectId"
      />
    </div>
    <ProjectsProjectFilterSummary
      v-if="cardFilter.active.value && !cardFilter.archived.value && !backlogLoading && !backlogError"
      :project-id="projectId"
      :shown="matchCount"
      :total="totalCount"
      :assignees="cardAssignees"
    />
    <UAlert
      v-if="backlogError"
      color="error"
      :description="$t('projects.detail.backlogError')"
      role="alert"
    />

    <ProjectsProjectArchivedCards
      v-else-if="cardFilter.archived.value"
      :project-id="projectId"
      :query="query"
    />
    <div
      v-else-if="filtering && !matchCount && !backlogLoading"
      class="flex flex-col items-center gap-3 py-8 text-center text-sm text-muted"
      data-search-empty
    >
      <template v-if="cardFilter.active.value">
        <p class="font-semibold text-highlighted">
          {{ $t('cards.filters.noMatchTitle') }}
        </p>
        <p v-if="!query && (cardFilter.epicKeys.value.length || cardFilter.statuses.value.length || cardFilter.types.value.length || cardFilter.fieldFilters.value.length)">
          {{ $t('cards.filters.noMatchFilters') }}
        </p>
        <p v-else-if="!query">
          {{ $t('cards.filters.noMatchBacklog', { names: cardFilter.selected.value.map(label => label.name).join(', ') }, cardFilter.selected.value.length) }}
        </p>
      </template>
      <p v-else>
        {{ $t('sprint.noMatches') }}
      </p>
      <div class="flex gap-2">
        <UButton
          v-if="query"
          color="neutral"
          variant="outline"
          size="sm"
          data-search-clear-all
          @click="search = ''; focusSearch()"
        >
          {{ $t('cards.backlog.search.clearAction') }}
        </UButton>
        <UButton
          v-if="cardFilter.active.value"
          color="neutral"
          variant="outline"
          size="sm"
          data-filter-clear-all
          @click="cardFilter.clear()"
        >
          {{ $t('cards.filters.clear') }}
        </UButton>
      </div>
    </div>
    <div
      v-else
      class="flex flex-col"
      :class="sprintMode ? ['max-sm:-mx-4'] : 'gap-2'"
      data-backlog-list
    >
      <template
        v-for="(section, sectionIndex) in sectionOrder"
        :key="section"
      >
        <section
          v-if="showSection(section)"
          class="flex flex-col transition-colors"
          :class="[
            sprintMode ? 'border bg-elevated max-md:border-x-0 md:rounded-xl' : 'rounded-lg',
            sprintMode && (isPinnedSection(section) ? 'border-primary' : 'border-default'),
            { 'bg-primary/5 ring-2 ring-primary/50 ring-inset': draggedSectionKey && sectionDropTarget === section }
          ]"
          :data-section-drop-target="draggedSectionKey && sectionDropTarget === section ? '' : undefined"
          :data-backlog-section="section"
          :aria-labelledby="`backlog-${section}`"
          @dragenter="overSection($event, section)"
          @dragover="overSection($event, section)"
          @drop="dropSection"
        >
          <div class="@container">
            <div
              class="flex items-center"
              :class="[
                sprintMode ? 'min-h-12 gap-x-2 px-4 @max-4xl:flex-wrap md:min-h-[52px] md:px-2.5' : 'gap-1 max-md:flex-wrap',
                { 'opacity-50': draggedSectionKey === section }
              ]"
              data-section-header
            >
              <span
                v-if="!sprintMode || !isPinnedSection(section)"
                class="grid size-7 shrink-0 place-items-center rounded max-md:hidden"
                :class="isPinnedSection(section) ? 'text-transparent' : reorderLocked ? 'cursor-not-allowed opacity-40' : 'cursor-grab active:cursor-grabbing'"
                :draggable="canEdit && !reorderLocked && !isPinnedSection(section)"
                :aria-disabled="reorderLocked && !isPinnedSection(section) ? true : undefined"
                :title="isPinnedSection(section) ? undefined : reorderLocked ? reorderReason : $t('cards.backlog.sections.reorder', { section: sectionLabel(section) })"
                data-section-handle
                @dragstart="reorderLocked ? $event.preventDefault() : startSectionDrag($event, section)"
                @dragend="finishSectionDrag"
              >
                <UIcon
                  v-if="!isPinnedSection(section)"
                  name="i-lucide-grip-vertical"
                  class="size-4 text-dimmed"
                  aria-hidden="true"
                />
              </span>
              <div
                v-if="renamingKey === section"
                class="flex min-h-11 min-w-0 flex-1 items-center gap-2 px-1 md:min-h-9"
              >
                <h2
                  :id="`backlog-${section}`"
                  class="sr-only"
                  data-section-title
                >
                  {{ sectionLabel(section) }}
                </h2>
                <ProjectsProjectSectionRename
                  :project-id="props.projectId"
                  :section-key="section"
                  @done="finishRename(section)"
                />
              </div>
              <!-- A heading inside a button is not announced as one, so the heading goes around it. -->
              <h2
                v-else
                class="contents"
                :aria-labelledby="`backlog-${section}`"
              >
                <button
                  type="button"
                  class="group flex min-h-11 min-w-0 flex-1 flex-wrap cursor-pointer items-center gap-2 rounded-md text-start focus-visible:outline-2 focus-visible:outline-primary md:min-h-9"
                  :class="{ 'px-1': !sprintMode, '@4xl:flex-initial': projectStore.activeSprint?.key === section && projectStore.activeSprint.endDate, 'cursor-default': filtering }"
                  :aria-expanded="!!filtering || isOpen(section)"
                  :disabled="!!filtering"
                  @click="toggleSection(section)"
                >
                  <span
                    class="grid shrink-0 place-items-center text-dimmed"
                    :class="sprintMode ? 'size-3.5 md:w-6' : 'size-7'"
                  >
                    <UIcon
                      name="i-tabler-chevron-down"
                      class="size-3.5 transition-transform duration-200"
                      :class="{ '-rotate-90': !filtering && !isOpen(section) }"
                      aria-hidden="true"
                    />
                  </span>
                  <span
                    :id="`backlog-${section}`"
                    class="font-semibold wrap-anywhere text-highlighted"
                    :class="sprintMode ? 'text-sm' : 'text-[13px]'"
                    data-section-title
                  >
                    {{ sectionLabel(section) }}
                  </span>
                  <span
                    v-if="isPlannedSprint(section)"
                    class="inline-flex h-[22px] items-center rounded-full border border-default px-2 text-xs font-medium text-muted"
                    data-sprint-tag
                  >
                    {{ section === nextSprint ? $t('sprint.nextLabel') : $t('cards.backlog.sections.planned') }}
                  </span>
                  <USkeleton
                    v-if="backlogLoading"
                    class="h-4 w-5 rounded"
                  />
                  <span
                    v-else-if="projectStore.activeSprint?.key !== section"
                    class="text-xs font-normal tabular-nums text-dimmed"
                    data-section-card-count
                  >
                    <template v-if="cardFilter.active.value">
                      {{ $t(sprintMode ? 'cards.filters.sectionCardCount' : 'cards.filters.sectionCount', { shown: visibleCards[section]!.length, total: cardsBySection[section]!.length }) }}
                    </template>
                    <template v-else>
                      {{ sprintMode ? $t('sprint.cardCount', visibleCards[section]!.length) : visibleCards[section]!.length }}
                    </template>
                  </span>
                  <span
                    v-if="isPinnedSection(section) && !sprintMode"
                    class="inline-flex h-[22px] items-center gap-1.5 rounded-full border border-primary bg-primary/10 px-2 text-xs font-medium text-highlighted"
                    data-board-tag
                  >
                    <UIcon
                      name="i-tabler-layout-columns"
                      class="size-3"
                      aria-hidden="true"
                    />
                    {{ $t('projects.detail.feedsBoard') }}
                  </span>
                  <span
                    v-if="projectStore.activeSprint?.key === section"
                    class="inline-flex h-[22px] items-center gap-1 rounded-full border border-primary bg-tint px-2 text-xs font-medium text-highlighted"
                    data-active-sprint
                  >
                    <UIcon
                      name="i-tabler-player-play"
                      class="hidden size-3.5 md:block"
                    />
                    {{ $t('sprint.active') }}
                  </span>
                </button>
              </h2>
              <template v-if="projectStore.activeSprint?.key === section">
                <span
                  v-if="projectStore.activeSprint.endDate"
                  class="inline-flex items-center gap-1.5 text-xs whitespace-nowrap text-muted @max-4xl:order-2 @max-4xl:mb-2.5 @4xl:me-auto"
                >
                  <UIcon
                    name="i-tabler-calendar"
                    class="size-3.5"
                  />
                  {{ $t('sprint.endsOn', { date: formatDate(projectStore.activeSprint.endDate, locale) }) }}
                </span>
              </template>
              <ProjectsProjectEstimateTotal
                v-if="estimates && renamingKey !== section"
                :total="estimates[section]"
                class="ms-auto"
                :class="projectStore.activeSprint?.key === section
                  ? '@max-4xl:order-2 @max-4xl:mb-2.5'
                  : sprintMode ? '@4xl:me-2 @max-4xl:order-last @max-4xl:mb-2 @max-4xl:w-full @max-4xl:ps-9' : 'md:me-2 max-md:order-last max-md:mb-2 max-md:w-full max-md:ps-9'"
              />
              <template v-if="projectStore.activeSprint?.key === section">
                <ProjectsProjectSprintProgress
                  compact
                  class="@max-4xl:order-1 @max-4xl:mb-2.5 @max-4xl:w-full"
                />
              </template>
              <ProjectsProjectSprintStart
                v-if="isPlannedSprint(section) && canEdit"
                :project-id="projectId"
                :section-key="section"
                :name="sectionLabel(section)"
                :count="cardsBySection[section]!.length"
              />
              <div
                v-if="projectStore.activeSprint?.key === section"
                class="flex gap-2 @max-4xl:order-3 @max-4xl:mb-3.5 @max-4xl:w-full"
              >
                <UButton
                  :to="`/projects/${projectId}/board`"
                  class="h-11 cursor-pointer justify-center rounded-[9px] bg-transparent px-3 text-[13px] ring-default whitespace-nowrap hover:bg-tint hover:ring-primary @max-4xl:flex-1 md:h-[34px]"
                  color="neutral"
                  variant="outline"
                >
                  <UIcon
                    name="i-tabler-layout-columns"
                    class="hidden size-3.5 md:block"
                  />
                  {{ $t('sprint.board') }}
                </UButton>
                <ProjectsProjectSprintComplete
                  v-if="canEdit"
                  grow
                  :project-id="projectId"
                  :section-key="section"
                />
              </div>
              <UDropdownMenu
                v-if="canEdit"
                :items="sectionMenu(section)"
                :content="{ onCloseAutoFocus: keepFocusWhenRenaming }"
              >
                <UButton
                  color="neutral"
                  variant="ghost"
                  size="sm"
                  icon="i-tabler-dots"
                  class="tap-target size-7 justify-center"
                  :aria-label="$t('cards.backlog.sections.actions', { section: sectionLabel(section) })"
                  :data-section-actions="section"
                />
              </UDropdownMenu>
            </div>
          </div>
          <UCollapsible :open="!!filtering || isOpen(section)">
            <template #content>
              <div
                class="relative"
                :class="{ 'border-t border-default': visibleCards[section]!.length }"
                data-section-body
                @dragenter.prevent="tableDropTarget($event, section)"
                @dragover.prevent="tableDropTarget($event, section)"
                @drop.prevent="dropTableCard($event, section)"
              >
                <div>
                  <div
                    v-if="!backlogLoading && !visibleCards[section]!.length"
                    class="my-1 flex h-11 items-center justify-center rounded-[10px] border-[1.5px] border-dashed px-3 text-center text-xs text-dimmed transition-colors"
                    :class="[isDropTarget(section, null) ? 'border-primary bg-primary/5' : 'border-default', { 'mx-2 my-2': sprintMode }]"
                    :data-section-empty="filtering ? undefined : ''"
                    :data-section-no-matches="filtering ? '' : undefined"
                  >
                    {{ filtering ? $t('cards.backlog.search.sectionEmpty', { section: sectionLabel(section) }) : $t('cards.backlog.sectionEmpty', { section: sectionLabel(section) }) }}
                  </div>
                  <UTable
                    v-else
                    :data="visibleCards[section]!"
                    :get-row-id="card => card.id"
                    :columns="backlogColumns"
                    :class="{ 'max-md:[&_tr]:py-1.5 md:[&_tr:hover]:bg-accented': sprintMode }"
                    :loading="backlogLoading"
                    :meta="{ style: { tr: row => backlogRowStyle(section, row, selectedCardKey) } }"
                    :ui="{
                      tbody: 'divide-y divide-default max-md:block',
                      root: 'relative overflow-visible @container',
                      base: 'min-w-full overflow-visible max-md:block',
                      thead: 'h-0 max-md:hidden',
                      th: 'h-0 max-h-0 overflow-hidden p-0 text-[0px] leading-none',
                      empty: 'p-0',
                      separator: 'hidden',
                      td: 'h-[45px] max-md:h-auto',
                      tr: 'group transition-colors hover:bg-wash focus-within:bg-wash max-md:grid max-md:grid-cols-[auto_auto_1fr_auto_auto] max-md:items-center max-md:gap-x-2 max-md:px-2 max-md:py-2.5'
                    }"
                  >
                    <template #card-cell="{ row }">
                      <div
                        class="relative flex w-full min-w-0 cursor-grab items-center active:cursor-grabbing max-md:contents"
                        :class="{ 'z-20': editingTitleCardKey === row.original.key }"
                        :data-card-row="row.original.key"
                        :draggable="canEdit && !reorderLocked"
                        @click="openCard(row.original.key)"
                        @dragstart="reorderLocked ? $event.preventDefault() : startDragging($event, row.original)"
                        @dragend="finishDragging"
                        @dragenter.prevent="showDropTarget(section, row.original.key)"
                        @dragover.prevent="showDropTarget(section, row.original.key)"
                        @drop.stop.prevent="dropCard(section, row.original.key, $event)"
                      >
                        <div
                          v-if="isBoundaryPreviewLine(section, row.original.key)"
                          class="pointer-events-none absolute inset-x-0 z-10 h-0.5"
                          data-boundary-preview
                          :class="boundaryDrag?.movingDown && boundaryDrag.cardKeys.length ? 'bottom-0' : 'top-0'"
                        >
                          <span
                            data-boundary-count
                            class="absolute start-0.5 top-0 z-20 inline-flex h-5 -translate-y-1/2 items-center rounded-full bg-button px-2 text-[11px] font-semibold whitespace-nowrap text-on-button"
                          >
                            {{ boundaryLabel }}
                          </span>
                        </div>
                        <div class="flex w-full min-w-0 items-center gap-2.5 max-md:contents">
                          <button
                            type="button"
                            :aria-label="$t('cards.backlog.reorder', { key: row.original.key })"
                            :aria-describedby="reorderLocked ? 'backlog-search-reason' : 'backlog-reorder-hint'"
                            :title="reorderLocked ? reorderReason : undefined"
                            class="tap-target grid size-7 shrink-0 cursor-grab place-items-center rounded disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-primary max-md:col-start-1 max-md:row-span-2 max-md:row-start-1 max-md:self-start"
                            :disabled="reorderLocked"
                            data-row-handle
                            @click.stop
                            @keydown="canEdit && handleRowKeydown($event, row.original)"
                            @blur="cancelKeyboardMoveOnBlur"
                          >
                            <UIcon
                              name="i-lucide-grip-vertical"
                              class="size-4 text-dimmed transition-colors group-focus-within:text-muted group-hover:text-muted"
                              aria-hidden="true"
                            />
                          </button>
                          <span class="flex shrink-0 items-center gap-2.5 max-md:col-start-2 max-md:row-start-1">
                            <span class="grid">
                              <!-- Holds the width: the longest key, styled as CardKey, drawn by CSS so it is not text on the page. -->
                              <span
                                class="invisible col-start-1 row-start-1 text-xs font-medium tabular-nums whitespace-nowrap before:font-semibold before:content-[attr(data-prefix)] after:content-[attr(data-number)]"
                                :data-prefix="longestKey.slice(0, longestKey.indexOf('-'))"
                                :data-number="longestKey.slice(longestKey.indexOf('-'))"
                                aria-hidden="true"
                              />
                              <CardKey
                                :card-key="row.original.key"
                                class="col-start-1 row-start-1"
                              />
                            </span>
                            <span class="size-4">
                              <CardTypeIcon
                                :type="row.original.type"
                                :card-type="row.original.cardType"
                                :label="row.original.cardType?.name"
                                class="size-3.5"
                              />
                            </span>
                          </span>
                          <div class="relative min-h-7 w-full min-w-0 flex-1 self-stretch max-md:col-span-4 max-md:col-start-2 max-md:row-start-2">
                            <div
                              v-if="editingTitleCardKey === row.original.key"
                              class="absolute inset-x-0 top-0 z-30"
                            >
                              <UTextarea
                                v-model="editingTitle"
                                autofocus
                                class="w-full"
                                :rows="1"
                                autoresize
                                size="sm"
                                @click.stop
                                @keydown.enter.prevent="saveTitle(row.original)"
                                @keydown.esc.prevent="cancelTitleEditing()"
                              />
                              <div class="flex justify-end gap-1 pt-1">
                                <UButton
                                  :aria-label="$t('cards.backlog.confirmTitle')"
                                  icon="i-tabler-check"
                                  color="neutral"
                                  variant="outline"
                                  size="xs"
                                  class="size-7 justify-center"
                                  @click.stop="saveTitle(row.original)"
                                />
                                <UButton
                                  :aria-label="$t('cards.backlog.cancelTitleEditing')"
                                  icon="i-tabler-x"
                                  color="neutral"
                                  variant="outline"
                                  size="xs"
                                  class="size-7 justify-center"
                                  @click.stop="cancelTitleEditing()"
                                />
                              </div>
                            </div>
                            <div
                              v-else
                              class="flex w-full min-w-0 items-center gap-2 max-md:flex-wrap max-md:gap-y-1"
                            >
                              <!-- A plain link: the router would otherwise follow it even when a click only starts editing. -->
                              <a
                                :href="`/cards/${row.original.key}`"
                                :data-card-key="row.original.key"
                                :data-drop-before="row.original.key"
                                :title="row.original.title"
                                :aria-label="`${row.original.key}: ${row.original.title}, ${row.original.statusName}`"
                                class="block w-0 min-w-0 flex-1 truncate py-1 max-md:flex-[1_0_100%] text-sm text-highlighted focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-primary"
                                @click.stop.prevent="canEdit && openCardKey === row.original.key ? startTitleEditing(row.original) : openCard(row.original.key)"
                                @dragenter.prevent="showDropTarget(section, row.original.key)"
                                @dragover.prevent="showDropTarget(section, row.original.key)"
                                @drop.stop.prevent="dropCard(section, row.original.key, $event)"
                              >
                                {{ row.original.title }}
                              </a>
                              <CardBlocked :card="row.original" />
                              <CardDueDate
                                v-if="row.original.dueDate"
                                :date="row.original.dueDate"
                                class="max-md:order-2"
                                :done="row.original.status === 'done'"
                              />
                              <CardPriorityIcon
                                v-if="row.original.priority"
                                :priority="row.original.priority"
                                class="max-md:order-1"
                                named
                              />
                              <CardEstimate
                                v-if="row.original.estimate"
                                :points="row.original.estimate"
                                class="max-md:order-3"
                              />
                            </div>
                          </div>
                        </div>
                      </div>
                    </template>
                    <template #subtasks-cell="{ row }">
                      <span
                        v-if="row.original.hasSubtasks"
                        role="img"
                        :aria-label="$t('cards.backlog.hasSubtasks')"
                        class="inline-flex align-middle"
                      >
                        <UIcon
                          name="i-tabler-subtask"
                          class="size-4 text-muted"
                          aria-hidden="true"
                        />
                      </span>
                    </template>
                    <template #epic-cell="{ row }">
                      <NuxtLink
                        v-if="row.original.epic"
                        :to="epicLink(row.original.epic.key)"
                        :title="row.original.epic.title"
                        class="inline-flex h-6 max-w-[clamp(7rem,24cqw,14rem)] items-center rounded-md bg-accented px-2 hover:text-highlighted focus-visible:outline-2 focus-visible:outline-primary"
                      >
                        <CardEpicLabel
                          :epic="row.original.epic"
                          data-card-epic
                        />
                      </NuxtLink>
                    </template>
                    <template #assignees-cell="{ row }">
                      <CardAssigneeStack
                        :assignees="row.original.assignees"
                        class="[--stack-ring:var(--ui-bg-elevated)]"
                      />
                    </template>
                    <template #status-cell="{ row }">
                      <UDropdownMenu
                        :items="statusItems(row.original)"
                        :disabled="!canEdit"
                        @click.stop
                      >
                        <button
                          type="button"
                          :aria-label="$t('cards.backlog.changeStatus', { key: row.original.key, status: row.original.statusName })"
                          class="tap-target box-content inline-flex h-[22px] shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-2 text-xs font-medium whitespace-nowrap focus-visible:outline-2 focus-visible:outline-primary"
                          :class="[STATUS_PILL[row.original.status], { 'opacity-60': updatingCardKey === row.original.key }]"
                          :data-status-pill="row.original.status"
                        >
                          <CardStatusIcon
                            :status="row.original.status"
                            class="!size-3"
                          />
                          <span
                            class="max-w-28 truncate"
                            data-status-label
                          >{{ row.original.statusName }}</span>
                        </button>
                      </UDropdownMenu>
                    </template>
                  </UTable>
                </div>
                <div
                  v-if="(isDropTarget(section, null) || isBoundaryPreviewEnd(section)) && cardsBySection[section]!.length"
                  class="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex h-0.5 items-center"
                  data-boundary-preview
                >
                  <span
                    class="absolute inset-0 bg-primary"
                    aria-hidden="true"
                  />
                  <span
                    v-if="isBoundaryPreviewEnd(section)"
                    data-boundary-count
                    class="pointer-events-none relative z-20 ml-1.5 inline-flex h-5 items-center rounded-full bg-button px-2 text-[11px] font-semibold whitespace-nowrap text-on-button"
                  >
                    {{ boundaryLabel }}
                  </span>
                </div>
              </div>
              <div
                :class="sprintMode ? 'flex flex-wrap items-center justify-between border-t border-default' : 'contents'"
              >
                <NuxtLink
                  v-if="projectStore.activeSprint?.key === section && projectStore.sprintDone"
                  :to="`/projects/${projectId}/board`"
                  class="flex h-[39px] items-center gap-2 px-3 text-xs text-muted hover:text-highlighted"
                >
                  <CardStatusIcon status="done" />
                  {{ $t('sprint.onBoard', projectStore.sprintDone) }}
                </NuxtLink>
                <CardInlineCreate
                  v-if="canEdit"
                  :class="{ 'min-w-0 pb-1.5 has-[form]:w-full': sprintMode }"
                  :project-id="props.projectId"
                  :backlog-section="section"
                  @created="addCreatedCard"
                />
              </div>
            </template>
          </UCollapsible>
          <!-- Where the dragged section lands: right under the section it is over. -->
          <div
            v-if="draggedSectionKey && sectionDropTarget === section"
            class="relative h-0.5 rounded bg-primary"
            data-section-drop-line
          >
            <span class="absolute end-1.5 top-0 inline-flex h-5 -translate-y-1/2 items-center rounded-full bg-button px-2 text-[11px] font-semibold whitespace-nowrap text-on-button">
              {{ $t('cards.backlog.sections.dropUnder', { section: sectionLabel(draggedSectionKey), target: sectionLabel(section) }) }}
            </span>
          </div>
        </section>

        <div
          v-if="sectionIndex < sectionOrder.length - 1 && !cardFilter.active.value"
          class="group/divider flex items-center gap-2 rounded-md text-dimmed touch-none focus-visible:outline-2 focus-visible:outline-primary hover:text-primary focus-visible:text-primary [@media(pointer:coarse)]:hidden"
          :class="[sprintMode ? 'mx-2 h-8 max-md:hidden' : 'h-6', reorderLocked ? 'cursor-not-allowed opacity-40' : 'cursor-ns-resize', { 'text-primary': isDraggingBoundary(section, sectionOrder[sectionIndex + 1]) }]"
          :data-active="isDraggingBoundary(section, sectionOrder[sectionIndex + 1])"
          :data-backlog-boundary="`${section}-${sectionOrder[sectionIndex + 1]}`"
          role="separator"
          aria-orientation="horizontal"
          tabindex="0"
          aria-valuemin="0"
          :aria-valuenow="cardsBySection[section]!.length"
          :aria-valuemax="cardsBySection[section]!.length + cardsBySection[sectionOrder[sectionIndex + 1]!]!.length"
          :aria-disabled="reorderLocked ? true : undefined"
          :title="reorderLocked ? reorderReason : undefined"
          :aria-describedby="reorderLocked ? 'backlog-search-reason' : 'backlog-boundary-hint'"
          :aria-label="$t('cards.backlog.moveBoundary', {
            from: sectionLabel(section),
            to: sectionLabel(sectionOrder[sectionIndex + 1]!)
          })"
          @pointerdown="!reorderLocked && startBoundaryDrag($event, section, sectionOrder[sectionIndex + 1]!)"
          @keydown="canEdit && !reorderLocked && handleBoundaryKeydown($event, section, sectionOrder[sectionIndex + 1]!)"
          @blur="cancelKeyboardMoveOnBlur"
        >
          <span
            class="h-px flex-1 bg-border"
            aria-hidden="true"
          />
          <span
            class="grid h-5 shrink-0 place-items-center rounded-full group-hover/divider:border-primary group-data-[active=true]/divider:border-primary group-data-[active=true]/divider:bg-tint"
            :class="sprintMode ? 'w-4' : 'w-[34px] border border-default bg-elevated'"
            data-boundary-handle
            aria-hidden="true"
          >
            <UIcon
              name="i-tabler-arrows-move-vertical"
              class="size-3.5"
            />
          </span>
          <span
            class="h-px flex-1 bg-border"
            aria-hidden="true"
          />
        </div>
      </template>
    </div>
    <ProjectsProjectSectionDelete
      :project-id="props.projectId"
      :section-key="deletingKey"
      :card-count="deletingKey ? cardsBySection[deletingKey]?.length ?? 0 : 0"
      @close="finishDelete"
    />
  </section>
</template>
