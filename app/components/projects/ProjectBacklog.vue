<script setup lang="ts">
import type { DropdownMenuItem } from '@nuxt/ui'

import { useProjectStore } from '~/stores/project'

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
// Sprint controls exist only in sprint mode; a kanban project sees none of them, whatever type its sections have.
const sprintMode = computed(() => projectStore.mode === 'sprints')
const sectionOf = (key: string) => projectStore.sections.find(item => item.key === key)
const isPlannedSprint = (key: string) => sprintMode.value && sectionOf(key)?.sprintState === 'planned'
async function changeType(key: string, type: 'list' | 'sprint') {
  try {
    await projectStore.changeSectionType(props.projectId, key, type)
  } catch {
    toast.add({ title: t('cards.backlog.sections.typeError.title'), description: t('cards.backlog.sections.typeError.description'), color: 'error' })
  }
}
const renamingKey = ref<string>()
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
  disabled: !canStepSection(section, -1) || movingSection.value,
  onSelect: () => stepSection(section, -1)
}, {
  label: t('cards.backlog.sections.moveDown'),
  icon: 'i-tabler-arrow-down',
  disabled: !canStepSection(section, 1) || movingSection.value,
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

  cancelTitleEditing()
}

onMounted(() => document.addEventListener('pointerdown', handleOutsideEdit))
onBeforeUnmount(() => document.removeEventListener('pointerdown', handleOutsideEdit))
</script>

<template>
  <section>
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
    <div class="mb-3 flex justify-end">
      <ProjectsProjectSectionAdd :project-id="props.projectId" />
    </div>
    <UAlert
      v-if="backlogError"
      color="error"
      :description="$t('projects.detail.backlogError')"
      role="alert"
    />

    <div
      v-else
      class="flex flex-col gap-2"
      data-backlog-list
    >
      <template
        v-for="(section, sectionIndex) in sectionOrder"
        :key="section"
      >
        <section
          class="flex flex-col rounded-lg transition-colors"
          :class="{ 'bg-primary/5 ring-2 ring-primary/50 ring-inset': draggedSectionKey && sectionDropTarget === section }"
          :data-section-drop-target="draggedSectionKey && sectionDropTarget === section ? '' : undefined"
          :data-backlog-section="section"
          :aria-labelledby="`backlog-${section}`"
          @dragenter="overSection($event, section)"
          @dragover="overSection($event, section)"
          @drop="dropSection"
        >
          <div
            class="flex items-center gap-1"
            :class="{ 'opacity-50': draggedSectionKey === section }"
            data-section-header
          >
            <span
              class="grid size-7 shrink-0 place-items-center rounded max-md:hidden"
              :class="isPinnedSection(section) ? 'text-transparent' : 'cursor-grab active:cursor-grabbing'"
              :draggable="!isPinnedSection(section)"
              :title="isPinnedSection(section) ? undefined : $t('cards.backlog.sections.reorder', { section: sectionLabel(section) })"
              data-section-handle
              @dragstart="startSectionDrag($event, section)"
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
              <span
                :id="`backlog-${section}`"
                class="sr-only"
                role="heading"
                aria-level="3"
              >
                {{ sectionLabel(section) }}
              </span>
              <ProjectsProjectSectionRename
                :project-id="props.projectId"
                :section-key="section"
                @done="finishRename(section)"
              />
            </div>
            <button
              v-else
              type="button"
              class="group flex min-h-11 min-w-0 flex-1 flex-wrap cursor-pointer items-center gap-2 rounded-md px-1 text-start focus-visible:outline-2 focus-visible:outline-primary md:min-h-9"
              :aria-expanded="isOpen(section)"
              @click="toggleSection(section)"
            >
              <span class="grid size-7 shrink-0 place-items-center text-dimmed">
                <UIcon
                  name="i-tabler-chevron-down"
                  class="size-3.5 transition-transform duration-200"
                  :class="{ '-rotate-90': !isOpen(section) }"
                  aria-hidden="true"
                />
              </span>
              <span
                :id="`backlog-${section}`"
                class="text-[13px] font-semibold wrap-anywhere text-highlighted"
                role="heading"
                aria-level="3"
              >
                {{ sectionLabel(section) }}
              </span>
              <USkeleton
                v-if="backlogLoading"
                class="h-4 w-5 rounded"
              />
              <span
                v-else-if="projectStore.activeSprint?.key !== section"
                class="text-xs font-normal tabular-nums text-dimmed"
              >
                {{ cardsBySection[section]!.length }}
              </span>
              <span
                v-if="isPlannedSprint(section)"
                class="inline-flex h-[22px] items-center rounded-full border border-default px-2 text-xs font-medium text-muted"
                data-sprint-tag
              >
                {{ $t('cards.backlog.sections.planned') }}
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
              <template v-if="projectStore.activeSprint?.key === section">
                <span
                  class="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary"
                  data-active-sprint
                >{{ $t('sprint.active') }}</span>
                <span
                  v-if="projectStore.activeSprint.endDate"
                  class="whitespace-nowrap text-xs text-muted"
                >{{ $t('sprint.endsOn', { date: formatDate(projectStore.activeSprint.endDate, locale) }) }}</span>
                <span class="text-xs text-muted">
                  {{ $t('sprint.progress', { done: cardsBySection[section]!.filter(card => card.status === 'done').length, total: cardsBySection[section]!.length }) }}
                </span>
              </template>
            </button>
            <ProjectsProjectSprintStart
              v-if="isPlannedSprint(section)"
              :project-id="projectId"
              :section-key="section"
              :name="sectionLabel(section)"
              :count="cardsBySection[section]!.length"
            />
            <UButton
              v-if="projectStore.activeSprint?.key === section"
              :to="`/projects/${projectId}/board`"
              color="neutral"
              variant="ghost"
              size="sm"
              icon="i-tabler-layout-columns"
              :aria-label="$t('sprint.board')"
            >
              <span class="hidden md:inline">{{ $t('sprint.board') }}</span>
            </UButton>
            <UDropdownMenu
              :items="sectionMenu(section)"
              :content="{ onCloseAutoFocus: keepFocusWhenRenaming }"
            >
              <UButton
                color="neutral"
                variant="ghost"
                size="sm"
                icon="i-tabler-dots"
                class="size-7 justify-center"
                :aria-label="$t('cards.backlog.sections.actions', { section: sectionLabel(section) })"
                :data-section-actions="section"
              />
            </UDropdownMenu>
          </div>
          <UCollapsible :open="isOpen(section)">
            <template #content>
              <div
                class="relative"
                :class="{ 'border-t border-default': cardsBySection[section]!.length }"
                data-section-body
                @dragenter.prevent="tableDropTarget($event, section)"
                @dragover.prevent="tableDropTarget($event, section)"
                @drop.prevent="dropTableCard($event, section)"
              >
                <div>
                  <div
                    v-if="!backlogLoading && !cardsBySection[section]!.length"
                    class="my-1 flex h-11 items-center justify-center rounded-[10px] border-[1.5px] border-dashed px-3 text-center text-xs text-dimmed transition-colors"
                    :class="isDropTarget(section, null) ? 'border-primary bg-primary/5' : 'border-default'"
                    data-section-empty
                  >
                    {{ $t('cards.backlog.sectionEmpty', { section: sectionLabel(section) }) }}
                  </div>
                  <UTable
                    v-else
                    :data="cardsBySection[section]!"
                    :columns="backlogColumns"
                    :loading="backlogLoading"
                    :meta="{ style: { tr: row => backlogRowStyle(section, row, selectedCardKey) } }"
                    :ui="{
                      tbody: 'divide-y divide-default max-md:block',
                      root: 'relative overflow-visible',
                      base: 'min-w-full overflow-visible max-md:block',
                      thead: 'h-0 max-md:hidden',
                      th: 'h-0 max-h-0 overflow-hidden p-0 text-[0px] leading-none',
                      empty: 'p-0',
                      separator: 'hidden',
                      td: 'h-[45px] max-md:h-auto',
                      tr: 'group transition-colors hover:bg-elevated focus-within:bg-elevated max-md:grid max-md:grid-cols-[auto_auto_1fr_auto_auto] max-md:items-center max-md:gap-x-2 max-md:px-2 max-md:py-2.5'
                    }"
                  >
                    <template #card-cell="{ row }">
                      <div
                        class="relative flex w-full min-w-0 cursor-grab items-center active:cursor-grabbing max-md:contents"
                        :class="{ 'z-20': editingTitleCardKey === row.original.key }"
                        :data-card-row="row.original.key"
                        draggable="true"
                        @click="openCard(row.original.key)"
                        @dragstart="startDragging($event, row.original)"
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
                            class="absolute start-0.5 top-0 z-20 inline-flex h-5 -translate-y-1/2 items-center rounded-full bg-(--cf-button) px-2 text-[11px] font-semibold whitespace-nowrap text-white"
                          >
                            {{ boundaryLabel }}
                          </span>
                        </div>
                        <div class="flex w-full min-w-0 items-center gap-2.5 max-md:contents">
                          <button
                            type="button"
                            :aria-label="$t('cards.backlog.reorder', { key: row.original.key })"
                            aria-describedby="backlog-reorder-hint"
                            class="grid size-7 shrink-0 cursor-grab place-items-center rounded focus-visible:outline-2 focus-visible:outline-primary max-md:col-start-1 max-md:row-span-2 max-md:row-start-1 max-md:self-start"
                            data-row-handle
                            @click.stop
                            @keydown="handleRowKeydown($event, row.original)"
                            @blur="cancelKeyboardMoveOnBlur"
                          >
                            <UIcon
                              name="i-lucide-grip-vertical"
                              class="size-4 text-dimmed transition-colors group-focus-within:text-muted group-hover:text-muted"
                              aria-hidden="true"
                            />
                          </button>
                          <CardKey
                            :card-key="row.original.key"
                            class="w-11 shrink-0 max-md:col-start-2 max-md:row-start-1"
                          />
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
                                @keydown.esc.prevent="cancelTitleEditing"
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
                                  @click.stop="cancelTitleEditing"
                                />
                              </div>
                            </div>
                            <div
                              v-else
                              class="flex w-full min-w-0 items-center gap-2"
                            >
                              <!-- A plain link: the router would otherwise follow it even when a click only starts editing. -->
                              <a
                                :href="`/cards/${row.original.key}`"
                                :data-card-key="row.original.key"
                                :data-drop-before="row.original.key"
                                :title="row.original.title"
                                :aria-label="`${row.original.key}: ${row.original.title}, ${$t(`cards.detail.status.${row.original.status}`)}`"
                                class="block w-0 min-w-0 flex-1 truncate py-1 text-sm text-highlighted focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-primary"
                                @click.stop.prevent="openCardKey === row.original.key ? startTitleEditing(row.original) : openCard(row.original.key)"
                                @dragenter.prevent="showDropTarget(section, row.original.key)"
                                @dragover.prevent="showDropTarget(section, row.original.key)"
                                @drop.stop.prevent="dropCard(section, row.original.key, $event)"
                              >
                                {{ row.original.title }}
                              </a>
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
                        class="inline-flex h-6 max-w-56 items-center rounded-md bg-accented px-2 hover:text-highlighted focus-visible:outline-2 focus-visible:outline-primary"
                      >
                        <CardEpicLabel
                          :epic="row.original.epic"
                          data-card-epic
                        />
                      </NuxtLink>
                    </template>
                    <template #status-cell="{ row }">
                      <UDropdownMenu
                        :items="statusItems(row.original)"
                        @click.stop
                      >
                        <button
                          type="button"
                          :aria-label="$t('cards.backlog.changeStatus', { key: row.original.key })"
                          class="box-content inline-flex h-[22px] shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-2 text-xs font-medium whitespace-nowrap focus-visible:outline-2 focus-visible:outline-primary"
                          :class="[STATUS_PILL[row.original.status], { 'opacity-60': updatingCardKey === row.original.key }]"
                          :data-status-pill="row.original.status"
                        >
                          <CardStatusIcon
                            :status="row.original.status"
                            class="!size-3"
                          />
                          <span
                            class="whitespace-nowrap"
                            data-status-label
                          >{{ $t(`cards.detail.status.${row.original.status}`) }}</span>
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
                    class="pointer-events-none relative z-20 ml-1.5 inline-flex h-5 items-center rounded-full bg-(--cf-button) px-2 text-[11px] font-semibold whitespace-nowrap text-white"
                  >
                    {{ boundaryLabel }}
                  </span>
                </div>
              </div>
              <CardInlineCreate
                :project-id="props.projectId"
                :backlog-section="section"
                @created="addCreatedCard"
              />
            </template>
          </UCollapsible>
          <!-- Where the dragged section lands: right under the section it is over. -->
          <div
            v-if="draggedSectionKey && sectionDropTarget === section"
            class="relative h-0.5 rounded bg-primary"
            data-section-drop-line
          >
            <span class="absolute end-1.5 top-0 inline-flex h-5 -translate-y-1/2 items-center rounded-full bg-(--cf-button) px-2 text-[11px] font-semibold whitespace-nowrap text-white">
              {{ $t('cards.backlog.sections.dropUnder', { section: sectionLabel(draggedSectionKey), target: sectionLabel(section) }) }}
            </span>
          </div>
        </section>

        <div
          v-if="sectionIndex < sectionOrder.length - 1"
          class="group/divider flex h-6 cursor-ns-resize items-center gap-2 rounded-md text-dimmed touch-none focus-visible:outline-2 focus-visible:outline-primary hover:text-primary focus-visible:text-primary [@media(pointer:coarse)]:hidden"
          :class="{ 'text-primary': isDraggingBoundary(section, sectionOrder[sectionIndex + 1]) }"
          :data-active="isDraggingBoundary(section, sectionOrder[sectionIndex + 1])"
          :data-backlog-boundary="`${section}-${sectionOrder[sectionIndex + 1]}`"
          role="separator"
          aria-orientation="horizontal"
          tabindex="0"
          aria-describedby="backlog-boundary-hint"
          :aria-label="$t('cards.backlog.moveBoundary', {
            from: sectionLabel(section),
            to: sectionLabel(sectionOrder[sectionIndex + 1]!)
          })"
          @pointerdown="startBoundaryDrag($event, section, sectionOrder[sectionIndex + 1]!)"
          @keydown="handleBoundaryKeydown($event, section, sectionOrder[sectionIndex + 1]!)"
          @blur="cancelKeyboardMoveOnBlur"
        >
          <span
            class="h-px flex-1 bg-border"
            aria-hidden="true"
          />
          <span
            class="grid h-5 w-[34px] shrink-0 place-items-center rounded-full border border-default bg-elevated group-hover/divider:border-primary group-data-[active=true]/divider:border-primary group-data-[active=true]/divider:bg-tint"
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
