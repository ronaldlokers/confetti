<script setup lang="ts">
const props = defineProps<{ projectId: string }>()
const {
  addCreatedCard,
  backlogColumns,
  backlogError,
  backlogLoading,
  backlogRowStyle,
  boundaryDrag,
  cardsBySection,
  dropCard,
  dropTableCard,
  finishDragging,
  highlightedCardId,
  isBoundaryPreviewEnd,
  isBoundaryPreviewLine,
  isDropTarget,
  moveBoundaryWithKeyboard,
  moveItems,
  movingCardId,
  sectionOrder,
  showDropTarget,
  startBoundaryDrag,
  startDragging,
  tableDropTarget
} = useProjectBacklog(props.projectId)
</script>

<template>
  <section class="mt-8">
    <div class="flex justify-end">
      <CardCreateModal
        :project-id="props.projectId"
        @created="addCreatedCard"
      >
        <UButton
          icon="i-tabler-plus"
          aria-keyshortcuts="C"
        >
          {{ $t('cards.create.submit') }}
          <UKbd
            value="c"
            size="sm"
            aria-hidden="true"
          />
        </UButton>
      </CardCreateModal>
    </div>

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
                class="relative rounded-lg border border-default bg-default"
                @dragenter.prevent="tableDropTarget($event, section)"
                @dragover.prevent="tableDropTarget($event, section)"
                @drop.prevent="dropTableCard($event, section)"
              >
                <div class="rounded-lg">
                  <UTable
                    :data="cardsBySection[section]"
                    :columns="backlogColumns"
                    :loading="backlogLoading"
                    :meta="{ style: { tr: row => backlogRowStyle(section, row) } }"
                    :ui="{
                      tbody: 'divide-y divide-default',
                      root: 'relative overflow-visible',
                      base: 'min-w-full overflow-visible',
                      thead: 'h-0',
                      th: 'h-0 max-h-0 overflow-hidden p-0 text-[0px] leading-none',
                      separator: 'hidden',
                      tr: 'group transition-colors hover:bg-elevated focus-within:bg-elevated'
                    }"
                  >
                    <template #card-cell="{ row }">
                      <div
                        class="relative flex min-w-0 cursor-grab items-center active:cursor-grabbing"
                        :data-card-row="row.original.key"
                        draggable="true"
                        @dragstart="startDragging($event, row.original)"
                        @dragend="finishDragging"
                        @dragenter.prevent="showDropTarget(section, row.original.key)"
                        @dragover.prevent="showDropTarget(section, row.original.key)"
                        @drop.stop.prevent="dropCard(section, row.original.key, $event)"
                      >
                        <div
                          v-if="isBoundaryPreviewLine(section, row.original.key)"
                          class="pointer-events-none absolute inset-x-0 top-0 z-10 h-0.5"
                        >
                          <span
                            class="absolute -start-2 top-0 z-20 -translate-y-1/2 rounded-full border border-primary bg-primary px-2 py-0.5 text-xs font-medium text-white"
                          >
                            {{ $t('cards.backlog.cardsToMove', boundaryDrag?.cardKeys.length ?? 0) }}
                          </span>
                        </div>
                        <NuxtLink
                          :to="`/cards/${row.original.key}`"
                          :data-card-key="row.original.key"
                          :data-drop-before="row.original.key"
                          :aria-label="row.original.status === 'in_progress'
                            ? `${row.original.key}: ${row.original.title}, ${$t('cards.detail.status.in_progress')}`
                            : `${row.original.key}: ${row.original.title}`"
                          class="flex min-w-0 flex-1 items-center gap-3 px-1 py-2 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-primary"
                          :class="{ 'bg-primary/10': row.original.id === highlightedCardId }"
                          @dragenter.prevent="showDropTarget(section, row.original.key)"
                          @dragover.prevent="showDropTarget(section, row.original.key)"
                          @drop.stop.prevent="dropCard(section, row.original.key, $event)"
                        >
                          <span class="shrink-0 font-mono text-xs font-medium text-muted">
                            {{ row.original.key }}
                          </span>
                          <span class="min-w-0 flex-1 truncate text-sm">
                            {{ row.original.title }}
                          </span>
                        </NuxtLink>
                      </div>
                    </template>
                    <template #status-cell="{ row }">
                      <UBadge
                        v-if="row.original.status === 'in_progress'"
                        color="info"
                        variant="soft"
                        size="sm"
                      >
                        {{ $t('cards.detail.status.in_progress') }}
                      </UBadge>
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
                      <div class="px-4 py-3 text-sm text-muted">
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
