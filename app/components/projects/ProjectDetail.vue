<script setup lang="ts">
import type { ProjectResponse } from '#shared/contracts/project'

const props = defineProps<{
  project: ProjectResponse
  initialTab: 'backlog' | 'board' | 'epics'
}>()
const route = useRoute()
const { t } = useI18n()
const tabs = computed(() => [
  { label: t('projects.detail.backlog'), value: 'backlog', icon: 'i-tabler-list' },
  { label: t('projects.detail.board'), value: 'board', icon: 'i-tabler-layout-kanban' },
  { label: t('projects.epics.title'), value: 'epics', icon: 'i-tabler-bolt' }
])
const selectedTab = computed(() => {
  if (route.path.endsWith('/board')) return 'board'
  if (route.path.endsWith('/epics')) return 'epics'
  return props.initialTab
})
const isDesktop = ref<boolean>()
const detailPanelWidth = ref(520)
const resizingPanel = ref(false)
const selectedCardKey = computed(() => {
  const value = route.query.card
  return typeof value === 'string' && value ? value : undefined
})

function selectTab(value: string | number) {
  const tab = value === 'board' || value === 'epics' ? value : 'backlog'
  return navigateTo(`/projects/${props.project.id}${tab === 'backlog' ? '' : `/${tab}`}`)
}

function selectCard(cardKey: string) {
  return navigateTo({ query: { ...route.query, card: cardKey } }, { replace: true })
}

function closeCard() {
  const query = { ...route.query }
  delete query.card
  return navigateTo({ query }, { replace: true })
}

function startPanelResize(event: PointerEvent) {
  if (!isDesktop.value) return

  const startX = event.clientX
  const startWidth = detailPanelWidth.value
  const handle = event.currentTarget as HTMLElement
  const layout = handle.closest('[data-card-layout]')
  const maximumPanelWidth = layout ? Math.max(360, layout.clientWidth - 496) : 800
  handle.setPointerCapture(event.pointerId)

  function resizePanel(moveEvent: PointerEvent) {
    detailPanelWidth.value = Math.min(
      Math.min(800, maximumPanelWidth),
      Math.max(360, startWidth - (moveEvent.clientX - startX))
    )
  }

  function stopResize() {
    resizingPanel.value = false
    handle.removeEventListener('pointermove', resizePanel)
    handle.removeEventListener('pointerup', stopResize)
    handle.removeEventListener('pointercancel', stopResize)
  }

  resizingPanel.value = true
  handle.addEventListener('pointermove', resizePanel)
  handle.addEventListener('pointerup', stopResize)
  handle.addEventListener('pointercancel', stopResize)
}

onMounted(() => {
  isDesktop.value = window.matchMedia('(min-width: 1024px)').matches
})

useSeoMeta({ title: props.project.name })
</script>

<template>
  <div class="min-w-0">
    <UContainer class="pt-2">
      <UButton
        to="/"
        icon="i-tabler-arrow-left"
        color="neutral"
        variant="link"
        class="mb-1 px-0"
      >
        {{ $t('projects.list.title') }}
      </UButton>
      <header class="flex items-center gap-4">
        <h1 class="min-w-0 truncate text-2xl font-semibold">
          {{ project.name }}
        </h1>
      </header>
    </UContainer>

    <nav
      class="border-b border-default"
      :aria-label="$t('projects.detail.navigation')"
    >
      <UContainer>
        <UTabs
          data-project-tabs
          :items="tabs"
          :model-value="selectedTab"
          variant="link"
          :content="false"
          :ui="{ list: 'border-b-0', indicator: '!bottom-0 !z-10 !h-px' }"
          @update:model-value="selectTab"
        />
      </UContainer>
    </nav>

    <UContainer class="pt-2 pb-8">
      <div
        class="mt-2 flex-none"
        data-card-layout
        :style="isDesktop && selectedCardKey && selectedTab === 'backlog' ? { paddingInlineEnd: `${detailPanelWidth}px` } : undefined"
      >
        <div class="flex items-stretch gap-4">
          <div class="min-w-0 flex-1">
            <ProjectsProjectBacklog
              v-if="selectedTab === 'backlog'"
              :project-id="project.id"
              @select="selectCard"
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
          <aside
            v-if="isDesktop && selectedCardKey && selectedTab === 'backlog'"
            class="fixed top-14 end-0 bottom-0 z-30 overflow-hidden border-y border-s border-default bg-default shadow-xl"
            :class="{ 'select-none': resizingPanel }"
            :style="{ width: `${detailPanelWidth}px` }"
          >
            <div
              class="absolute inset-y-0 start-0 z-10 flex w-3 -translate-x-1/2 cursor-col-resize items-center justify-center touch-none"
              role="separator"
              aria-orientation="vertical"
              tabindex="0"
              @pointerdown="startPanelResize"
            >
              <span class="h-12 w-0.5 rounded-full bg-border" />
            </div>
            <CardDetailPanel
              :card-key="selectedCardKey"
              @close="closeCard"
            />
          </aside>
        </div>
      </div>

      <USlideover
        v-if="isDesktop === false && selectedCardKey && selectedTab === 'backlog'"
        :open="true"
        side="right"
        :transition="false"
        :overlay="false"
        :dismissible="false"
        :close="false"
        :ui="{ content: '!top-14 !bottom-0 !right-0 !w-[calc(100vw_-_3rem)] !max-w-[calc(100vw_-_3rem)] border-s border-t border-default', body: 'p-0' }"
        @update:open="closeCard"
      >
        <template #body>
          <CardDetailPanel
            :card-key="selectedCardKey"
            @close="closeCard"
          />
        </template>
      </USlideover>

      <UModal
        v-if="selectedCardKey && selectedTab !== 'backlog'"
        :open="true"
        :dismissible="true"
        :close="false"
        :ui="{ content: 'flex max-h-[calc(100vh-2rem)] flex-col sm:max-w-2xl', body: 'flex min-h-0 flex-1 overflow-hidden !p-0' }"
        @update:open="closeCard"
      >
        <template #body>
          <div class="h-[calc(100vh-2rem)] max-h-[calc(100vh-2rem)] w-full pb-4">
            <CardDetailPanel
              :card-key="selectedCardKey"
              @close="closeCard"
            />
          </div>
        </template>
      </UModal>
    </UContainer>
  </div>
</template>
