<script setup lang="ts">
import type { CardResponse } from '#shared/contracts/card'
import type { ProjectResponse } from '#shared/contracts/project'
import { useProjectStore } from '~/stores/project'

const { canEdit } = useProjectAccess()
const props = defineProps<{
  project: ProjectResponse
  initialTab: 'backlog' | 'board' | 'epics' | 'table'
}>()
const route = useRoute()
const store = useProjectStore()
const { t } = useI18n()
const selectedTab = computed(() => {
  if (route.path.endsWith('/board')) return 'board'
  if (route.path.endsWith('/epics')) return 'epics'
  return props.initialTab
})
const pageLabel = computed(() => t({
  backlog: 'projects.detail.backlog',
  board: 'projects.detail.board',
  epics: 'projects.epics.title',
  table: 'projects.table.title'
}[selectedTab.value]))
const breadcrumb = computed(() => [
  { label: props.project.name, to: `/projects/${props.project.id}` },
  { label: pageLabel.value }
])
const selectedCardKey = computed(() => {
  const value = route.query.card
  return typeof value === 'string' && value ? value : undefined
})

// The store feeds both lists, so the new card shows up in the Inbox without a reload.
async function addCreatedCard(card: CardResponse) {
  store.upsertCard(card)
  store.createdCardKey = card.key
  await store.refresh()
}

function selectCard(cardKey: string) {
  return navigateTo({ query: { ...route.query, card: cardKey } }, { replace: true })
}

function closeCard() {
  const query = { ...route.query }
  delete query.card
  return navigateTo({ query }, { replace: true })
}

// The panel docks next to the list when the page body (not the viewport) has room for both.
const PANEL_WIDTH = 440
const MIN_LIST_WIDTH = 760
const body = ref<HTMLElement>()
const bodyWidth = ref(0)
// ponytail: @vueuse/core is only a transitive dependency here, so a plain ResizeObserver stands in for useElementSize.
let resizeObserver: ResizeObserver | undefined
const docked = computed(() => bodyWidth.value >= PANEL_WIDTH + MIN_LIST_WIDTH)
const dockedPanelOpen = computed(() => docked.value && Boolean(selectedCardKey.value))

function closeDockedOnEscape(event: KeyboardEvent) {
  if (event.key !== 'Escape' || event.defaultPrevented || !dockedPanelOpen.value) return
  if (document.querySelector('[role="menu"], [role="listbox"]')) return
  if (event.target instanceof HTMLElement && event.target.closest('input, textarea, [contenteditable]')) return
  void closeCard()
}

onMounted(() => {
  document.addEventListener('keydown', closeDockedOnEscape)
  if (!body.value) return
  resizeObserver = new ResizeObserver(([entry]) => {
    bodyWidth.value = entry?.contentRect.width ?? 0
  })
  resizeObserver.observe(body.value)
})
onBeforeUnmount(() => {
  document.removeEventListener('keydown', closeDockedOnEscape)
  resizeObserver?.disconnect()
})

// Return focus to the card's link when a docked panel closes, as the slideover does.
watch(selectedCardKey, async (_key, previous) => {
  if (_key || !previous || !docked.value) return
  await nextTick()
  document.querySelector<HTMLElement>(`a[data-card-key="${previous}"], a[data-board-card="${previous}"]`)?.focus()
})

// The board fills the panel body from md up; backlog and epics keep their natural height.
const fillHeight = computed(() => selectedTab.value === 'board')
const backlog = useTemplateRef('backlog')
const newIssue = useTemplateRef('newIssue')
const sprintBacklog = computed(() => selectedTab.value === 'backlog' && store.mode === 'sprints')
const sprintBoard = computed(() => fillHeight.value && store.mode === 'sprints')

useSeoMeta({ title: () => `${pageLabel.value} · ${props.project.name}` })
</script>

<template>
  <AppPage
    :breadcrumb="breadcrumb"
  >
    <template #actions>
      <template v-if="selectedTab === 'epics'">
        <ProjectsProjectEpicCreate
          v-if="canEdit"
          :project-id="project.id"
        />
      </template>
      <template v-else>
        <UButton
          v-if="sprintBacklog"
          class="md:hidden"
          color="neutral"
          variant="ghost"
          icon="i-tabler-search"
          :aria-label="$t('sprint.search')"
          @click="backlog?.focusSearch()"
        />
        <ProjectsProjectNewIssue
          v-if="canEdit"
          ref="newIssue"
          :project-id="project.id"
          :link-toast="selectedTab === 'board'"
          @created="addCreatedCard"
        />
      </template>
    </template>
    <h1 class="sr-only">
      {{ project.name }}
    </h1>

    <div
      ref="body"
      class="flex flex-1"
      :class="{ 'min-h-0': docked || fillHeight }"
      data-project-body
    >
      <div
        class="flex min-w-0 flex-1 flex-col"
        :class="{ 'min-h-0 overflow-y-auto': docked }"
      >
        <UContainer
          :class="[
            selectedTab === 'backlog' || selectedTab === 'table' || sprintBoard ? 'max-w-none pt-5 pb-10 lg:px-6' : 'pt-2 pb-8',
            { 'md:flex md:min-h-0 md:flex-1 md:flex-col md:pb-4': fillHeight }
          ]"
        >
          <div
            class="flex-none"
            :class="{ 'mt-2': selectedTab !== 'backlog' && selectedTab !== 'table' && !sprintBoard, 'md:flex md:min-h-0 md:flex-1 md:flex-col': fillHeight }"
            data-card-layout
          >
            <div
              class="flex items-stretch gap-4"
              :class="{ 'md:min-h-0 md:flex-1': fillHeight }"
            >
              <div
                class="min-w-0 flex-1"
                :class="{ 'md:flex md:min-h-0 md:flex-col': fillHeight }"
              >
                <ProjectsProjectBacklog
                  v-if="selectedTab === 'backlog'"
                  ref="backlog"
                  :project-id="project.id"
                  @select="selectCard"
                />
                <ProjectsProjectTable
                  v-else-if="selectedTab === 'table'"
                  :project-id="project.id"
                  @select="selectCard"
                  @new-issue="newIssue?.show()"
                />
                <ProjectsProjectBoard
                  v-else-if="selectedTab === 'board'"
                  :project-id="project.id"
                  @select="selectCard"
                />
                <ProjectsProjectEpics
                  v-else
                  :project-id="project.id"
                />
              </div>
            </div>
          </div>
        </UContainer>
      </div>

      <aside
        v-if="dockedPanelOpen && selectedCardKey"
        class="min-h-0 w-[440px] shrink-0 overflow-hidden border-s border-default"
        data-card-panel-docked
      >
        <CardDetailPanel
          :card-key="selectedCardKey"
          @close="closeCard"
        />
      </aside>
    </div>

    <USlideover
      v-if="selectedCardKey && !docked"
      :open="true"
      side="right"
      :close="false"
      :ui="{ content: 'w-full sm:max-w-[440px] border-s border-default', body: 'min-h-0 flex-1 p-0 sm:p-0' }"
      :content="{ onOpenAutoFocus: (event: Event) => event.preventDefault() }"
      @update:open="closeCard"
    >
      <template #body>
        <CardDetailPanel
          :card-key="selectedCardKey"
          @close="closeCard"
        />
      </template>
    </USlideover>
  </AppPage>
</template>
