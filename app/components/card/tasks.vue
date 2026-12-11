<script setup lang="ts">
import type { CardSummaryResponse } from '#shared/contracts/card'
import { CARD_STATUSES, type CardStatus } from '#shared/constants/card'
import { useProjectStore } from '~/stores/project'

const props = defineProps<{
  projectId: string
  parentCardKey: string
  tasks: CardSummaryResponse[]
  panel?: boolean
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
const addInput = ref<HTMLInputElement>()
const moving = ref(false)
const draggedTaskKey = ref<string>()
const dropTarget = ref<{ key: string, edge: 'top' | 'bottom' }>()
const completedCount = computed(() => props.tasks.filter(task => task.status === 'done').length)
const completion = computed(() => props.tasks.length ? completedCount.value / props.tasks.length * 100 : 0)

function openAdd() {
  adding.value = !adding.value
  collapsed.value = false
  if (adding.value) void nextTick(() => addInput.value?.focus())
}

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

// Enter and leaving the field (blur) both save; a second call while one is saving, or after Escape, does nothing.
let saving = false
async function save(task: CardSummaryResponse) {
  if (saving || editingKey.value !== task.key) return
  const value = editingTitle.value.trim()
  if (!value || value === task.title) {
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
    v-if="panel"
    class="flex flex-col gap-2"
    aria-labelledby="card-tasks-heading"
    data-card-tasks
  >
    <div class="flex items-center gap-3">
      <h2
        id="card-tasks-heading"
        class="text-sm font-semibold"
      >
        {{ $t('cards.detail.tasks.heading') }}
      </h2>
      <template v-if="tasks.length">
        <span class="text-xs tabular-nums text-muted">
          {{ $t('cards.detail.tasks.progressCount', { done: completedCount, total: tasks.length }) }}
        </span>
        <span
          class="h-1 max-w-[200px] flex-1 overflow-hidden rounded-sm bg-accented"
          role="img"
          :aria-label="$t('cards.detail.tasks.progress', { done: completedCount, total: tasks.length })"
        >
          <span
            class="block h-full rounded-sm bg-(image:--confetti-gradient) transition-[width]"
            :style="{ width: `${completion}%` }"
          />
        </span>
      </template>
      <UButton
        icon="i-tabler-plus"
        color="neutral"
        variant="ghost"
        class="ms-auto size-7 justify-center p-0 text-dimmed"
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
      class="flex flex-col rounded-xl border border-default bg-white p-1 dark:bg-elevated"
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
          v-if="tasks.length > 1"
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
        <UDropdownMenu :items="statusItems(task)">
          <!-- Same status icon as the backlog and board; a 24px target around the 16px icon. -->
          <button
            type="button"
            class="-m-1 grid size-6 shrink-0 cursor-pointer place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-primary"
            :aria-label="$t('cards.detail.changeStatus', { key: task.key })"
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
            class="size-6 shrink-0 p-1 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100"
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
          class="flex min-h-[38px] items-center gap-2.5 px-2"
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
            class="min-w-0 flex-1 bg-transparent text-sm text-highlighted outline-none placeholder:text-dimmed"
            :placeholder="$t('cards.detail.tasks.placeholder')"
            :aria-label="$t('cards.detail.tasks.placeholder')"
            @keydown.esc.prevent="adding = false"
          >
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

  <section
    v-else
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
              @blur="save(task)"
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
