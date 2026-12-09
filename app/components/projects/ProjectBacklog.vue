<script setup lang="ts">
const props = defineProps<{ projectId: string }>()
const emit = defineEmits<{ select: [cardKey: string] }>()
const epicLink = useContextualCardLink()
const selectedCardKey = ref<string>()
const {
  addCreatedCard,
  backlogColumns,
  backlogError,
  backlogLoading,
  backlogRowStyle,
  boundaryDrag,
  cardsBySection,
  cancelTitleEditing,
  dropCard,
  dropTableCard,
  finishDragging,
  editingTitle,
  editingTitleCardKey,
  isBoundaryPreviewEnd,
  isBoundaryPreviewLine,
  isDropTarget,
  moveBoundaryWithKeyboard,
  moveItems,
  movingCardId,
  sectionOrder,
  saveTitle,
  showDropTarget,
  startBoundaryDrag,
  startDragging,
  startTitleEditing,
  statusItems,
  tableDropTarget,
  statusColor,
  updatingCardKey
} = useProjectBacklog(props.projectId)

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
  <section class="mt-6">
    <UAlert
      v-if="backlogError"
      class="mt-6"
      color="error"
      :description="$t('projects.detail.backlogError')"
      role="alert"
    />

    <div
      v-else
      class="mt-6 space-y-3"
      data-backlog-list
    >
      <template
        v-for="(section, sectionIndex) in sectionOrder"
        :key="section"
      >
        <section
          class="rounded-xl bg-elevated/50 p-3"
          :data-backlog-section="section"
          :aria-labelledby="`backlog-${section}`"
        >
          <UCollapsible :default-open="true">
            <UButton
              color="neutral"
              variant="ghost"
              block
              class="justify-between px-2"
              :ui="{
                trailingIcon: 'transition-transform duration-200 group-data-[state=open]:rotate-180'
              }"
              trailing-icon="i-tabler-chevron-down"
            >
              <span class="flex items-center gap-2">
                <span
                  :id="`backlog-${section}`"
                  class="font-semibold"
                  role="heading"
                  aria-level="3"
                >
                  {{ $t(`cards.detail.backlogSection.${section}`) }}
                </span>
                <USkeleton
                  v-if="backlogLoading"
                  class="h-5 w-7 rounded-full"
                />
                <UBadge
                  v-else
                  color="neutral"
                  variant="soft"
                  size="sm"
                >
                  {{ cardsBySection[section].length }}
                </UBadge>
              </span>
            </UButton>

            <template #content>
              <div
                class="relative overflow-x-auto rounded-lg border border-default bg-default after:pointer-events-none after:absolute after:inset-y-0 after:end-0 after:w-6 after:bg-gradient-to-l after:from-default after:to-transparent after:content-['']"
                @dragenter.prevent="tableDropTarget($event, section)"
                @dragover.prevent="tableDropTarget($event, section)"
                @drop.prevent="dropTableCard($event, section)"
              >
                <div class="rounded-lg">
                  <UTable
                    :data="cardsBySection[section]"
                    :columns="backlogColumns"
                    :loading="backlogLoading"
                    :meta="{ style: { tr: row => backlogRowStyle(section, row, selectedCardKey) } }"
                    :ui="{
                      tbody: 'divide-y divide-default',
                      root: 'relative overflow-visible',
                      base: 'min-w-[36rem] overflow-visible lg:min-w-full',
                      thead: 'h-0',
                      th: 'h-0 max-h-0 overflow-hidden p-0 text-[0px] leading-none',
                      empty: 'p-0',
                      separator: 'hidden',
                      tr: 'group transition-colors hover:bg-elevated focus-within:bg-elevated'
                    }"
                  >
                    <template #card-cell="{ row }">
                      <div
                        class="relative flex w-full min-w-0 cursor-grab items-center active:cursor-grabbing"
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
                          :class="boundaryDrag?.movingDown && boundaryDrag.cardKeys.length ? 'bottom-0' : 'top-0'"
                        >
                          <span
                            class="absolute -start-2 top-0 z-20 -translate-y-1/2 rounded-full border border-primary bg-primary px-2 py-0.5 text-xs font-medium text-white"
                          >
                            {{ $t('cards.backlog.cardsToMove', boundaryDrag?.cardKeys.length ?? 0) }}
                          </span>
                        </div>
                        <div class="flex w-full min-w-0 items-center gap-2 px-1 py-1">
                          <span class="shrink-0 py-1 font-mono text-xs font-medium text-muted">
                            {{ row.original.key }}
                          </span>
                          <div class="relative min-h-7 w-full min-w-0 flex-1 self-stretch">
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
                              <NuxtLink
                                :to="`/cards/${row.original.key}`"
                                :data-card-key="row.original.key"
                                :data-drop-before="row.original.key"
                                :title="row.original.title"
                                :aria-label="`${row.original.key}: ${row.original.title}, ${$t(`cards.detail.status.${row.original.status}`)}`"
                                class="block w-0 min-w-0 flex-1 truncate py-1 text-sm focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-primary"
                                @click.stop.prevent="openCard(row.original.key)"
                                @dragenter.prevent="showDropTarget(section, row.original.key)"
                                @dragover.prevent="showDropTarget(section, row.original.key)"
                                @drop.stop.prevent="dropCard(section, row.original.key, $event)"
                              >
                                {{ row.original.title }}
                              </NuxtLink>
                              <UButton
                                v-if="selectedCardKey === row.original.key && editingTitleCardKey !== row.original.key"
                                :aria-label="$t('cards.backlog.editTitle')"
                                icon="i-tabler-edit-filled"
                                color="neutral"
                                variant="ghost"
                                size="xs"
                                class="shrink-0"
                                @click.stop="startTitleEditing(row.original)"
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
                      <UTooltip
                        v-if="row.original.epic"
                        :text="row.original.epic.title"
                        :ui="{ content: 'h-auto max-w-xs', text: 'wrap-anywhere whitespace-normal' }"
                      >
                        <NuxtLink
                          :to="epicLink(row.original.epic.key)"
                          class="inline-flex items-center gap-1 rounded font-mono text-xs whitespace-nowrap text-muted hover:text-primary hover:underline focus-visible:outline-2 focus-visible:outline-primary"
                        >
                          <UIcon
                            name="i-tabler-bolt"
                            class="size-4 shrink-0"
                            aria-hidden="true"
                          />
                          {{ row.original.epic.key }}
                        </NuxtLink>
                      </UTooltip>
                    </template>
                    <template #status-cell="{ row }">
                      <UDropdownMenu
                        :items="statusItems(row.original)"
                        @click.stop
                      >
                        <UBadge
                          as="button"
                          type="button"
                          :aria-label="$t('cards.backlog.changeStatus', { key: row.original.key })"
                          :color="statusColor(row.original.status)"
                          variant="soft"
                          size="sm"
                          class="cursor-pointer gap-1"
                          :class="{ 'opacity-60': updatingCardKey === row.original.key }"
                        >
                          {{ $t(`cards.detail.status.${row.original.status}`) }}
                          <UIcon
                            name="i-tabler-chevron-down"
                            class="size-3"
                            aria-hidden="true"
                          />
                        </UBadge>
                      </UDropdownMenu>
                    </template>
                    <template #actions-cell="{ row }">
                      <UDropdownMenu :items="moveItems(row.original)">
                        <UButton
                          :aria-label="$t('cards.backlog.move', { key: row.original.key })"
                          icon="i-tabler-dots"
                          color="neutral"
                          variant="ghost"
                          size="xs"
                          class="size-6 shrink-0 p-1 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100"
                          :disabled="Boolean(movingCardId)"
                        />
                      </UDropdownMenu>
                    </template>
                    <template #empty>
                      <div class="px-4 py-4 text-sm text-muted">
                        {{ $t('cards.backlog.emptySection', {
                          section: $t(`cards.detail.backlogSection.${section}`)
                        }) }}
                      </div>
                    </template>
                  </UTable>
                </div>
                <div
                  v-if="(isDropTarget(section, null) || isBoundaryPreviewEnd(section)) && cardsBySection[section].length"
                  class="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex h-0.5 items-center"
                >
                  <span
                    class="absolute inset-0 bg-primary"
                    aria-hidden="true"
                  />
                  <span
                    v-if="isBoundaryPreviewEnd(section)"
                    class="pointer-events-none relative z-20 ml-2 rounded-full border border-primary bg-primary px-2 py-0.5 text-xs font-medium text-white"
                  >
                    {{ $t('cards.backlog.cardsToMove', boundaryDrag?.cardKeys.length ?? 0) }}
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
        </section>

        <div
          v-if="sectionIndex < sectionOrder.length - 1"
          class="group relative flex h-10 cursor-ns-resize items-center justify-center rounded-md px-2 touch-none transition-colors hover:bg-elevated focus-visible:outline-2 focus-visible:outline-primary [@media(pointer:coarse)]:hidden"
          :data-backlog-boundary="`${section}-${sectionOrder[sectionIndex + 1]}`"
          role="separator"
          aria-orientation="horizontal"
          tabindex="0"
          :aria-label="$t('cards.backlog.moveBoundary', {
            from: $t(`cards.detail.backlogSection.${section}`),
            to: $t(`cards.detail.backlogSection.${sectionOrder[sectionIndex + 1]}`)
          })"
          @pointerdown="startBoundaryDrag($event, section, sectionOrder[sectionIndex + 1]!)"
          @keydown="moveBoundaryWithKeyboard($event, section, sectionOrder[sectionIndex + 1]!)"
        >
          <USeparator
            class="w-full"
            icon="i-tabler-arrows-move-vertical"
            decorative
          />
        </div>
      </template>
    </div>
  </section>
</template>
