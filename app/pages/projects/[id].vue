<script setup lang="ts">
import type { ProjectResponse } from '#shared/contracts/project'

const route = useRoute()
const projectId = String(route.params.id)
const { t } = useI18n()
const tabs = computed(() => [
  {
    label: t('projects.detail.backlog'),
    value: 'backlog',
    icon: 'i-tabler-list'
  },
  {
    label: t('projects.detail.board'),
    value: 'board',
    icon: 'i-tabler-layout-kanban'
  }
])
const activeTab = computed(() => route.path.endsWith('/board') ? 'board' : 'backlog')
const { data: project, error } = await useFetch<ProjectResponse>(
  `/api/v1/projects/${projectId}`
)

if (error.value) {
  throw createError({
    statusCode: error.value.statusCode === 404 ? 404 : 500,
    statusMessage: error.value.statusCode === 404
      ? 'Project not found'
      : 'Unable to load project'
  })
}

if (!project.value) {
  throw createError({ statusCode: 404, statusMessage: 'Project not found' })
}

function selectTab(value: string | number) {
  return navigateTo(value === 'board' ? `/projects/${projectId}/board` : `/projects/${projectId}`)
}

const currentProject = project.value
const isDesktop = ref(false)
const detailPanelWidth = ref(520)
const resizingPanel = ref(false)
const selectedCardKey = computed(() => {
  const value = route.query.card
  return typeof value === 'string' && value ? value : undefined
})

function selectCard(cardKey: string) {
  return navigateTo({
    query: { ...route.query, card: cardKey }
  }, { replace: true })
}

function closeCard() {
  const query = { ...route.query }
  delete query.card
  return navigateTo({ query }, { replace: true })
}

async function refreshAfterCardUpdate() {
  await refreshNuxtData()
}

function startPanelResize(event: PointerEvent) {
  if (!isDesktop.value) return

  const startX = event.clientX
  const startWidth = detailPanelWidth.value
  const handle = event.currentTarget as HTMLElement
  const layout = handle.closest('[data-card-layout]')
  const minimumBacklogWidth = 480
  const layoutGap = 16
  const maximumPanelWidth = layout
    ? Math.max(360, layout.clientWidth - minimumBacklogWidth - layoutGap)
    : 800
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

useSeoMeta({ title: currentProject.name })
</script>

<template>
  <div :class="selectedCardKey ? 'min-w-0' : 'min-w-[40rem] lg:min-w-0'">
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
          {{ currentProject.name }}
        </h1>
      </header>
    </UContainer>

    <nav
      :aria-label="$t('projects.detail.navigation')"
    >
      <UContainer>
        <UTabs
          data-project-tabs
          :items="tabs"
          :model-value="activeTab"
          variant="link"
          :content="false"
          :ui="{ list: 'border-b-0', indicator: '!bottom-0 !z-10 !h-px' }"
          @update:model-value="selectTab"
        />
      </UContainer>
    </nav>

    <UContainer class="pt-2 pb-8">
      <div
        v-if="isDesktop"
        class="mt-2 flex-none"
        data-card-layout
        :style="selectedCardKey
          ? { paddingInlineEnd: `${detailPanelWidth}px` }
          : undefined"
      >
        <div class="flex items-stretch gap-4">
          <div class="min-w-0 flex-1">
            <ProjectsProjectBacklog
              :project-id="currentProject.id"
              @select="selectCard"
            />
          </div>
          <aside
            v-if="selectedCardKey"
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
              @updated="refreshAfterCardUpdate"
            />
          </aside>
        </div>
      </div>

      <div v-else>
        <ProjectsProjectBacklog
          :project-id="currentProject.id"
          @select="selectCard"
        />
        <USlideover
          v-if="selectedCardKey"
          :open="true"
          side="right"
          :transition="false"
          :overlay="false"
          :dismissible="false"
          :close="false"
          :ui="{ content: '!top-14 !bottom-0 !right-0 !w-[calc(100%-3rem)] border-s border-t border-default', body: 'p-0' }"
          @update:open="closeCard"
        >
          <template #body>
            <CardDetailPanel
              :card-key="selectedCardKey"
              @close="closeCard"
              @updated="refreshAfterCardUpdate"
            />
          </template>
        </USlideover>
      </div>
    </UContainer>
  </div>
</template>

<style scoped>
[data-project-tabs] :deep([data-slot='list'])::after {
  content: '';
  position: absolute;
  inset-inline-start: 50%;
  bottom: 0;
  width: 100vw;
  height: 1px;
  pointer-events: none;
  transform: translateX(-50%);
  background: var(--ui-border);
}
</style>
