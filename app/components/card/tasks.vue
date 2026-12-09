<script setup lang="ts">
import type { BadgeProps } from '@nuxt/ui'

import type { CardSummaryResponse } from '#shared/contracts/card'
import { CARD_STATUSES, type CardStatus } from '#shared/constants/card'
import { useProjectStore } from '~/stores/project'

const props = defineProps<{
  projectId: string
  parentCardKey: string
  tasks: CardSummaryResponse[]
}>()

const { t } = useI18n()
const route = useRoute()
const toast = useToast()
const store = useProjectStore()
const title = ref('')
const editingKey = ref<string>()
const editingTitle = ref('')
const pending = ref(false)
const collapsed = ref(false)
const adding = ref(false)
const moving = ref(false)
const draggedTaskKey = ref<string>()
const dropTarget = ref<{ key: string, edge: 'top' | 'bottom' }>()
const completedCount = computed(() => props.tasks.filter(task => task.status === 'done').length)
const completion = computed(() => props.tasks.length ? completedCount.value / props.tasks.length * 100 : 0)

function taskLink(key: string) {
  if (!route.path.startsWith('/projects/')) return `/cards/${key}`
  return {
    path: route.path.endsWith('/board') ? route.path : `/projects/${props.projectId}`,
    query: { ...route.query, card: key }
  }
}

function showError(message: 'create' | 'update' | 'move') {
  toast.add({
    title: t(`cards.detail.tasks.${message}Error.title`),
    description: t(`cards.detail.tasks.${message}Error.description`),
    color: 'error'
  })
}

async function create() {
  const value = title.value.trim()
  if (!value || pending.value || moving.value) return
  pending.value = true
  try {
    await store.createTask(props.parentCardKey, value)
    title.value = ''
    adding.value = false
  } catch {
    showError('create')
  } finally {
    pending.value = false
  }
}

function startEditing(task: CardSummaryResponse) {
  editingKey.value = task.key
  editingTitle.value = task.title
}

async function save(task: CardSummaryResponse) {
  const value = editingTitle.value.trim()
  if (!value || value === task.title) {
    editingKey.value = undefined
    return
  }
  try {
    await store.updateCard(task.key, { title: value })
    editingKey.value = undefined
  } catch {
    showError('update')
  }
}

async function updateStatus(task: CardSummaryResponse, status: CardStatus) {
  if (task.status === status) return
  try {
    await store.updateCard(task.key, { status })
  } catch {
    showError('update')
  }
}

function statusLabel(status: CardSummaryResponse['status']) {
  return t(`cards.detail.status.${status}`)
}

function statusItems(task: CardSummaryResponse) {
  return [CARD_STATUSES.map(status => ({
    label: statusLabel(status),
    type: 'checkbox' as const,
    checked: task.status === status,
    color: statusColor(status),
    disabled: task.status === status || pending.value,
    onSelect: () => updateStatus(task, status)
  }))]
}

function statusColor(status: CardStatus): NonNullable<BadgeProps['color']> {
  if (status === 'done') return 'success'
  if (status === 'in_progress') return 'info'
  return 'neutral'
}

function move(task: CardSummaryResponse, direction: -1 | 1) {
  const index = props.tasks.findIndex(item => item.key === task.key)
  const target = props.tasks[index + direction]
  if (index < 0 || !target) return
  return reorderTask(task.key, direction < 0 ? target.key : props.tasks[index + 2]?.key ?? null)
}

async function reorderTask(key: string, beforeTaskKey: string | null) {
  if (moving.value || pending.value) return
  const index = props.tasks.findIndex(task => task.key === key)
  if (index < 0 || beforeTaskKey === (props.tasks[index + 1]?.key ?? null)) return
  moving.value = true
  try {
    await store.moveTask(props.parentCardKey, key, beforeTaskKey)
  } catch {
    showError('move')
  } finally {
    moving.value = false
  }
}

function startDragging(event: DragEvent, key: string) {
  const transfer = event.dataTransfer
  if (!transfer || moving.value || pending.value) {
    event.preventDefault()
    return
  }
  draggedTaskKey.value = key
  transfer.effectAllowed = 'move'
  transfer.setData('text/plain', key)
  const row = (event.currentTarget as HTMLElement).closest('li')
  if (row) transfer.setDragImage(row, 12, row.offsetHeight / 2)
}

function stopDragging() {
  draggedTaskKey.value = undefined
  dropTarget.value = undefined
}

function getDropEdge(event: DragEvent) {
  const row = (event.currentTarget as HTMLElement).getBoundingClientRect()
  return event.clientY < row.top + row.height / 2 ? 'top' : 'bottom'
}

function dragOverTask(event: DragEvent, key: string) {
  if (!draggedTaskKey.value || draggedTaskKey.value === key) {
    dropTarget.value = undefined
    return
  }
  event.preventDefault()
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
  dropTarget.value = { key, edge: getDropEdge(event) }
}

function leaveTaskList(event: DragEvent) {
  if (event.relatedTarget instanceof Node && (event.currentTarget as HTMLElement).contains(event.relatedTarget)) return
  dropTarget.value = undefined
}

function dropTask(event: DragEvent, targetKey: string) {
  const key = draggedTaskKey.value
  if (!key || key === targetKey) return
  event.preventDefault()
  const edge = getDropEdge(event)
  stopDragging()
  const siblings = props.tasks.filter(task => task.key !== key)
  const targetIndex = siblings.findIndex(task => task.key === targetKey)
  if (targetIndex < 0) return
  return reorderTask(key, edge === 'top' ? targetKey : siblings[targetIndex + 1]?.key ?? null)
}

async function remove(task: CardSummaryResponse) {
  try {
    await store.deleteTask(props.parentCardKey, task.key)
  } catch {
    showError('update')
  }
}
</script>

<template>
  <section
    class="pt-6"
    aria-labelledby="card-tasks-heading"
  >
    <header
      v-if="tasks.length"
      class="flex items-center gap-2"
    >
      <UButton
        :icon="collapsed ? 'i-tabler-chevron-right' : 'i-tabler-chevron-down'"
        color="neutral"
        variant="ghost"
        size="xs"
        :aria-label="$t(collapsed ? 'cards.detail.tasks.expand' : 'cards.detail.tasks.collapse')"
        @click="collapsed = !collapsed"
      />
      <h2
        id="card-tasks-heading"
        class="text-sm font-semibold"
      >
        {{ $t('cards.detail.tasks.title') }}
      </h2>
      <UButton
        icon="i-tabler-plus"
        color="neutral"
        variant="ghost"
        size="xs"
        class="ms-auto"
        :aria-label="$t('cards.detail.tasks.add')"
        @click="adding = !adding; collapsed = false"
      />
    </header>

    <div
      v-if="!tasks.length"
      class="space-y-2"
    >
      <h2
        id="card-tasks-heading"
        class="text-sm font-semibold"
      >
        {{ $t('cards.detail.tasks.title') }}
      </h2>
      <UButton
        color="neutral"
        variant="ghost"
        size="sm"
        class="-ms-3 text-muted"
        @click="adding = true"
      >
        {{ $t('cards.detail.tasks.addSubtask') }}
      </UButton>
    </div>

    <div v-if="tasks.length && !collapsed">
      <div class="mt-3 flex items-center gap-3 text-xs text-muted">
        <div class="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-elevated">
          <div
            class="h-full rounded-full bg-primary transition-[width]"
            :style="{ width: `${completion}%` }"
          />
        </div>
        <span class="shrink-0">{{ completedCount }}/{{ tasks.length }} {{ $t('cards.detail.tasks.done') }}</span>
      </div>

      <ol
        class="mt-3 overflow-hidden rounded-lg border border-default"
        @dragleave="leaveTaskList"
      >
        <li
          v-for="(task, index) in tasks"
          :key="task.id"
          class="relative grid grid-cols-[auto_minmax(0,1fr)_auto_auto] items-center gap-2 border-b border-default px-2 py-2 last:border-b-0"
          :class="{ 'opacity-50': draggedTaskKey === task.key }"
          @dragover="dragOverTask($event, task.key)"
          @drop="dropTask($event, task.key)"
        >
          <span
            v-if="dropTarget?.key === task.key"
            class="pointer-events-none absolute inset-x-0 z-10 h-0.5 bg-primary"
            :class="dropTarget.edge === 'top' ? 'top-0' : 'bottom-0'"
            aria-hidden="true"
          />
          <span
            v-if="tasks.length > 1"
            :draggable="!moving && !pending"
            :title="$t('cards.detail.tasks.dragToReorder', { key: task.key })"
            class="inline-flex text-muted"
            :class="moving || pending ? 'cursor-default' : 'cursor-grab active:cursor-grabbing'"
            aria-hidden="true"
            @dragstart="startDragging($event, task.key)"
            @dragend="stopDragging"
          >
            <UIcon
              name="i-tabler-grip-vertical"
              class="pointer-events-none size-4"
            />
          </span>
          <UIcon
            v-else
            name="i-tabler-subtask"
            class="size-4 text-primary"
            aria-hidden="true"
          />
          <div class="flex min-w-0 items-center gap-2">
            <NuxtLink
              :to="taskLink(task.key)"
              class="shrink-0 text-xs font-medium text-primary underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-primary"
            >
              {{ task.key }}
            </NuxtLink>
            <UInput
              v-if="editingKey === task.key"
              v-model="editingTitle"
              autofocus
              class="min-w-0 flex-1"
              size="sm"
              @keydown.enter.prevent="save(task)"
              @keydown.esc.prevent="editingKey = undefined"
            />
            <button
              v-else
              type="button"
              class="min-w-0 truncate text-start text-sm"
              :class="{ 'text-muted line-through': task.status === 'done' }"
              @click="startEditing(task)"
            >
              {{ task.title }}
            </button>
          </div>
          <UDropdownMenu :items="statusItems(task)">
            <UBadge
              as="button"
              type="button"
              :color="statusColor(task.status)"
              variant="soft"
              size="xs"
              :aria-label="$t('cards.detail.changeStatus', { key: task.key })"
              class="cursor-pointer gap-1"
              @click.stop
            >
              {{ statusLabel(task.status) }}
              <UIcon
                name="i-tabler-chevron-down"
                class="size-3"
                aria-hidden="true"
              />
            </UBadge>
          </UDropdownMenu>
          <UDropdownMenu
            :items="[[{
              label: $t('cards.detail.tasks.moveUp', { key: task.key }),
              disabled: moving || pending || index === 0,
              onSelect: () => move(task, -1)
            }, {
              label: $t('cards.detail.tasks.moveDown', { key: task.key }),
              disabled: moving || pending || index === tasks.length - 1,
              onSelect: () => move(task, 1)
            }, {
              label: $t('cards.detail.tasks.delete', { key: task.key }),
              color: 'error' as const,
              disabled: moving,
              onSelect: () => remove(task)
            }]]"
          >
            <UButton
              icon="i-tabler-dots"
              color="neutral"
              variant="ghost"
              size="xs"
              :aria-label="$t('cards.detail.tasks.more', { key: task.key })"
            />
          </UDropdownMenu>
        </li>
      </ol>
    </div>

    <form
      v-if="adding"
      class="mt-3 flex gap-2"
      @submit.prevent="create"
    >
      <UInput
        v-model="title"
        autofocus
        class="min-w-0 flex-1"
        size="sm"
        :placeholder="$t('cards.detail.tasks.placeholder')"
      />
      <UButton
        type="submit"
        size="sm"
        :loading="pending"
        :disabled="moving"
      >
        {{ $t('cards.detail.tasks.add') }}
      </UButton>
    </form>
  </section>
</template>
