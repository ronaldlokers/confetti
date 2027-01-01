<script setup lang="ts">
import type { CardSummaryResponse } from '#shared/contracts/card'
import { allowsParent, type CardPriority } from '#shared/constants/card'
import { useProjectStore } from '~/stores/project'

const props = defineProps<{
  projectId: string
  parentCardKey: string
  parentTypeId?: string
  tasks: CardSummaryResponse[]
  // An archived card: no dragging; its fieldset disables the rest.
  readOnly?: boolean
}>()

const { t } = useI18n()
const route = useRoute()
const toast = useToast()
const store = useProjectStore()
void store.loadStatuses(props.projectId).catch(() => undefined)
const dueDate = ref<string | null>(null)
const priority = ref<CardPriority>(null)
const title = ref('')
const editingKey = ref<string>()
const editingTitle = ref('')
const pending = ref(false)
const adding = ref(false)
const addInput = ref<HTMLInputElement>()
const moving = ref(false)
const draggedTaskKey = ref<string>()
const dropTarget = ref<{ key: string, edge: 'top' | 'bottom' }>()
useLiveHold(() => !!draggedTaskKey.value || moving.value)
const { all: cardTypes } = useMainCardTypes(props.projectId)
// No Steps type allows this card's type: nothing to add (shown until the types have loaded).
const canAdd = computed(() => !cardTypes.value.length
  || cardTypes.value.some(type => type.level === 'task' && !type.archived && allowsParent(type, props.parentTypeId)))
const completedCount = computed(() => props.tasks.filter(task => task.status === 'done').length)
const completion = computed(() => props.tasks.length ? completedCount.value / props.tasks.length * 100 : 0)

function openAdd() {
  adding.value = !adding.value
  if (adding.value) void nextTick(() => addInput.value?.focus())
}

function taskLink(key: string) {
  if (!route.path.startsWith('/projects/')) return `/cards/${key}`
  return {
    path: route.path.endsWith('/board') ? route.path : `/projects/${props.projectId}/backlog`,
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
    await store.createTask(props.parentCardKey, value, priority.value, dueDate.value)
    dueDate.value = null
    priority.value = null
    title.value = ''
    adding.value = false
  } catch {
    showError('create')
  } finally {
    pending.value = false
  }
}

// Leaving an untouched title must not undo a change someone else made meanwhile.
let titleBefore = ''
function startEditing(task: CardSummaryResponse) {
  editingKey.value = task.key
  editingTitle.value = titleBefore = task.title
}

// Enter and leaving the field (blur) both save; a second call while one is saving, or after Escape, does nothing.
let saving = false
async function save(task: CardSummaryResponse) {
  if (saving || editingKey.value !== task.key) return
  const value = editingTitle.value.trim()
  if (!value || value === titleBefore) {
    editingKey.value = undefined
    return
  }
  saving = true
  try {
    await store.updateCard(task.key, { title: value })
    editingKey.value = undefined
  } catch {
    showError('update')
  } finally {
    saving = false
  }
}

async function updateStatus(task: CardSummaryResponse, status: string) {
  try {
    await store.updateCard(task.key, { status })
  } catch {
    showError('update')
  }
}

function statusItems(task: CardSummaryResponse) {
  return statusMenuItems(store.statusesOf(props.projectId), task, pending.value, statusId => updateStatus(task, statusId))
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
    class="flex flex-col gap-2"
    aria-labelledby="card-tasks-heading"
    data-card-tasks
  >
    <div class="flex items-center gap-3">
      <h2
        id="card-tasks-heading"
        class="text-xs/[18px] font-semibold tracking-[0.06em] text-dimmed uppercase"
      >
        {{ $t('cards.detail.tasks.heading') }}
      </h2>
      <template v-if="tasks.length">
        <span class="text-xs tabular-nums text-muted">
          {{ $t('cards.detail.tasks.progressCount', { done: completedCount, total: tasks.length }) }}
        </span>
        <span
          class="h-1 max-w-[200px] flex-1 overflow-hidden rounded-sm bg-track"
          role="img"
          :aria-label="$t('cards.detail.tasks.progress', { done: completedCount, total: tasks.length })"
        >
          <span
            class="block h-full rounded-sm bg-bar transition-[width]"
            :style="{ width: `${completion}%` }"
          />
        </span>
      </template>
      <UButton
        v-if="canAdd"
        icon="i-tabler-plus"
        color="neutral"
        variant="ghost"
        class="tap-target ms-auto size-7 justify-center p-0 text-dimmed"
        :ui="{ leadingIcon: 'size-3.5' }"
        :aria-label="$t('cards.detail.tasks.addSubtask')"
        @click="openAdd"
      />
    </div>

    <p
      v-if="!tasks.length && !adding"
      class="text-[13px] text-dimmed"
    >
      {{ $t('cards.detail.tasks.empty') }}
    </p>

    <ol
      v-if="tasks.length || adding"
      class="flex flex-col rounded-xl border border-default bg-elevated p-1"
      @dragleave="leaveTaskList"
    >
      <li
        v-for="(task, index) in tasks"
        :key="task.id"
        class="group relative flex min-h-[38px] items-center gap-2.5 rounded-lg px-2 text-sm text-muted"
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
          v-if="tasks.length > 1 && !readOnly"
          :draggable="!moving && !pending"
          :title="$t('cards.detail.tasks.dragToReorder', { key: task.key })"
          class="inline-flex text-dimmed"
          :class="moving || pending ? 'cursor-default' : 'cursor-grab active:cursor-grabbing'"
          aria-hidden="true"
          @dragstart="startDragging($event, task.key)"
          @dragend="stopDragging"
        >
          <UIcon
            name="i-lucide-grip-vertical"
            class="pointer-events-none size-4"
          />
        </span>
        <CardBlocked :card="task" />
        <UDropdownMenu :items="statusItems(task)">
          <!-- Same status icon as the backlog and board; a 24px target around the 16px icon. -->
          <button
            type="button"
            class="tap-target -m-1 grid size-6 shrink-0 cursor-pointer place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-primary"
            :aria-label="$t('cards.detail.changeStatus', { key: task.key, status: task.statusName })"
            :data-task-status="task.status"
            @click.stop
          >
            <CardStatusIcon
              :status="task.status"
              size="size-4"
            />
          </button>
        </UDropdownMenu>
        <NuxtLink
          :to="taskLink(task.key)"
          class="shrink-0 rounded text-xs font-medium tabular-nums text-dimmed hover:text-highlighted focus-visible:outline-2 focus-visible:outline-primary"
          data-task-key
        >{{ task.key }}</NuxtLink>
        <CardPriorityIcon
          v-if="task.priority"
          :priority="task.priority"
          named
        />
        <UInput
          v-if="editingKey === task.key"
          v-model="editingTitle"
          autofocus
          class="min-w-0 flex-1"
          size="sm"
          @keydown.enter.prevent="save(task)"
          @keydown.esc.prevent="editingKey = undefined"
          @blur="save(task)"
        />
        <button
          v-else
          type="button"
          class="min-w-0 flex-1 text-start text-sm/[21px] break-words text-muted"
          @click="startEditing(task)"
        >
          {{ task.title }}
        </button>
        <CardAssigneeStack
          :assignees="task.assignees"
          class="[--stack-ring:var(--ui-bg)]"
        />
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
            class="tap-target size-6 shrink-0 p-1 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100"
            :aria-label="$t('cards.detail.tasks.more', { key: task.key })"
          />
        </UDropdownMenu>
      </li>
      <li
        v-if="adding"
        class="min-h-[38px]"
        :class="{ 'mt-1 border-t border-default': tasks.length }"
      >
        <form
          class="flex min-h-[38px] flex-wrap items-center gap-2.5 px-2"
          @submit.prevent="create"
        >
          <UIcon
            name="i-tabler-plus"
            class="size-4 shrink-0 text-dimmed"
            aria-hidden="true"
          />
          <input
            ref="addInput"
            v-model="title"
            type="text"
            class="min-w-24 flex-1 bg-transparent text-sm text-highlighted outline-none placeholder:text-dimmed"
            :placeholder="$t('cards.detail.tasks.placeholder')"
            :aria-label="$t('cards.detail.tasks.placeholder')"
            @keydown.esc.prevent="adding = false"
          >
          <CardPriorityPicker
            v-model="priority"
            compact
            :disabled="pending"
          />
          <CardDuePicker
            v-model="dueDate"
            :disabled="pending"
          />
          <UButton
            type="submit"
            size="xs"
            :loading="pending"
            :disabled="moving"
          >
            {{ $t('cards.detail.tasks.add') }}
          </UButton>
        </form>
      </li>
    </ol>
  </section>
</template>
