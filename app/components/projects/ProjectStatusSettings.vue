<script setup lang="ts">
import { CARD_STATUSES, type CardStatus } from '#shared/constants/card'
import { statusNameSchema, type ProjectStatusResponse } from '#shared/contracts/status'

const props = defineProps<{ projectId: string }>()
const { t } = useI18n()
const toast = useToast()
const base = `/api/v1/projects/${props.projectId}/statuses`
const { data: list, refresh } = await useFetch<{ items: ProjectStatusResponse[] }>(base)

const CATEGORY_ICONS: Record<CardStatus, string> = { todo: 'i-tabler-circle', in_progress: 'i-tabler-circle-half-2', done: 'i-tabler-circle-check' }
const categories = computed(() => CARD_STATUSES.map(value => ({ value, label: t(`projects.statuses.categories.${value}`) })))

const isConflict = (error: unknown) => (error as { statusCode?: number })?.statusCode === 409
const isRule = (error: unknown) => (error as { statusCode?: number })?.statusCode === 422
function nameError(name: string) {
  if (statusNameSchema.safeParse(name).success) return undefined
  return t(name.trim() ? 'projects.statuses.nameTooLong' : 'projects.statuses.nameRequired')
}
const failed = () => toast.add({ title: t('projects.statuses.error'), description: t('projects.statuses.errorDescription'), color: 'error' })

// Board order: the server's, unless a drag or lift is under way.
const order = ref<string[]>([])
watch(() => list.value?.items, items => order.value = items?.map(item => item.id) ?? [], { immediate: true })
const rows = computed(() => order.value.flatMap(id => list.value?.items.find(item => item.id === id) ?? []))
const rowsTotal = computed(() => rows.value.length)

// Name drafts per row; Enter or leaving the field saves, Escape reverts.
const drafts = reactive<Record<string, { name: string, error?: string }>>({})
const draft = (item: ProjectStatusResponse) => drafts[item.id] ??= { name: item.name }
watch(() => list.value?.items, (items) => {
  for (const item of items ?? []) drafts[item.id] = { name: item.name }
})

async function patch(item: ProjectStatusResponse, body: { name?: string, category?: CardStatus }, row = draft(item)) {
  try {
    await $fetch(`${base}/${item.id}`, { method: 'PATCH', body })
  } catch (error) {
    if (isConflict(error)) row.error = t('projects.statuses.nameTaken', { name: row.name.trim() })
    else if (isRule(error)) toast.add({ title: t('projects.statuses.lastInCategory', { category: t(`projects.statuses.categories.${item.category}`).toLowerCase() }), color: 'error' })
    else failed()
    if (!row.error) await refresh()
    return
  }
  await refresh()
}

function saveName(item: ProjectStatusResponse) {
  const row = draft(item)
  if (row.name.trim() === item.name) return
  row.error = nameError(row.name)
  if (!row.error) return patch(item, { name: row.name })
}

function revertName(item: ProjectStatusResponse) {
  drafts[item.id] = { name: item.name }
}

// Add a status; it goes last.
const newName = ref('')
const newCategory = ref<CardStatus>('in_progress')
const createError = ref<string>()
const creating = ref(false)

async function create() {
  createError.value = nameError(newName.value)
  if (createError.value || creating.value) return
  creating.value = true
  try {
    await $fetch(base, { method: 'POST', body: { name: newName.value, category: newCategory.value } })
    newName.value = ''
    await refresh()
  } catch (error) {
    if (isConflict(error)) createError.value = t('projects.statuses.nameTaken', { name: newName.value.trim() })
    else failed()
  } finally {
    creating.value = false
  }
}

// Reordering: drag a row, or focus its handle, press Space, use the arrows, Space drops and Escape cancels.
const lifted = ref<{ id: string, from: string[] }>()
const dragging = ref<string>()
const announcement = ref('')
const nameOf = (id: string) => list.value?.items.find(item => item.id === id)?.name ?? ''

async function saveOrder(from: string[]) {
  if (order.value.join() === from.join()) return
  try {
    await $fetch(`${base}/order`, { method: 'PUT', body: { ids: order.value } })
  } catch {
    failed()
  }
  await refresh()
  // A failed refresh keeps the order the server has, never the unsaved one.
  order.value = list.value?.items.map(item => item.id) ?? order.value
}

function moveTo(id: string, index: number) {
  const next = order.value.filter(other => other !== id)
  next.splice(Math.min(Math.max(index, 0), next.length), 0, id)
  order.value = next
}

function describe(key: 'lifted' | 'moved' | 'dropped', id: string) {
  announcement.value = t(`projects.statuses.${key}`, { name: nameOf(id), position: order.value.indexOf(id) + 1, total: rowsTotal.value })
}

async function handleKey(event: KeyboardEvent, id: string) {
  const current = lifted.value
  if (event.key === ' ' || event.key === 'Enter') {
    event.preventDefault()
    if (!current) {
      lifted.value = { id, from: [...order.value] }
      describe('lifted', id)
      return
    }
    lifted.value = undefined
    describe('dropped', id)
    await saveOrder(current.from)
  } else if (current && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
    event.preventDefault()
    // Moving the row in the DOM blurs its handle; that blur is not the user leaving.
    moving = true
    moveTo(id, order.value.indexOf(id) + (event.key === 'ArrowUp' ? -1 : 1))
    describe('moved', id)
    await nextTick()
    document.querySelector<HTMLElement>(`[data-status-row="${id}"] [data-status-grip]`)?.focus()
    moving = false
  } else if (current && event.key === 'Escape') {
    event.preventDefault()
    order.value = current.from
    lifted.value = undefined
    announcement.value = t('projects.statuses.cancelled', { name: nameOf(id) })
  }
}

let moving = false
function cancelLift() {
  if (!lifted.value || moving) return
  order.value = lifted.value.from
  lifted.value = undefined
}

let dragFrom: string[] = []
function dragStart(event: DragEvent, id: string) {
  dragging.value = id
  dragFrom = [...order.value]
  event.dataTransfer?.setData('text/plain', id)
}
function dragOver(event: DragEvent, id: string) {
  if (!dragging.value) return
  event.preventDefault()
  if (dragging.value !== id) moveTo(dragging.value, order.value.indexOf(id))
}
async function dragEnd() {
  if (!dragging.value) return
  dragging.value = undefined
  await saveOrder(dragFrom)
}

// Deleting: a status in use asks where its cards go.
const deleting = ref<ProjectStatusResponse>()
const moveTarget = ref('')
const deletePending = ref(false)
const targets = computed(() => rows.value.filter(item => item.id !== deleting.value?.id))
const deleteOpen = computed({
  get: () => deleting.value !== undefined,
  set: (value) => {
    if (!value && !deletePending.value) deleting.value = undefined
  }
})

function askDelete(item: ProjectStatusResponse) {
  deleting.value = item
  // Another status of the same category keeps overviews and sprint progress as they are.
  moveTarget.value = (targets.value.find(other => other.category === item.category) ?? targets.value[0])?.id ?? ''
}

async function confirmDelete() {
  const item = deleting.value
  if (!item || deletePending.value) return
  deletePending.value = true
  try {
    await $fetch(`${base}/${item.id}`, { method: 'DELETE', query: item.cardCount ? { moveTo: moveTarget.value } : {} })
    deleting.value = undefined
    await refresh()
  } catch (error) {
    if (isRule(error)) toast.add({ title: t('projects.statuses.lastInCategory', { category: t(`projects.statuses.categories.${item.category}`).toLowerCase() }), color: 'error' })
    else failed()
    deleting.value = undefined
    await refresh()
  } finally {
    deletePending.value = false
  }
}
</script>

<template>
  <div class="flex flex-col gap-6">
    <section
      aria-labelledby="statuses-heading"
      class="overflow-hidden rounded-xl border border-default bg-muted"
      data-statuses
    >
      <div class="flex flex-col gap-0.5 px-4 py-3">
        <h2
          id="statuses-heading"
          class="text-[13px] font-semibold"
        >
          {{ $t('projects.statuses.boardOrder') }}
        </h2>
        <p
          id="statuses-help"
          class="text-xs text-dimmed"
        >
          {{ $t('projects.statuses.reorderHint') }}
        </p>
      </div>
      <div
        class="grid grid-cols-[28px_minmax(0,1fr)_150px_80px_36px] items-center gap-3 border-t border-default px-4 py-2 text-xs text-dimmed max-sm:hidden"
        aria-hidden="true"
      >
        <span /><span>{{ $t('projects.statuses.name') }}</span><span>{{ $t('projects.statuses.category') }}</span><span>{{ $t('projects.statuses.inUse') }}</span><span />
      </div>
      <ol :aria-label="$t('projects.statuses.listLabel')">
        <li
          v-for="item in rows"
          :key="item.id"
          class="grid grid-cols-[28px_minmax(0,1fr)_150px_80px_36px] items-start gap-3 border-t border-default px-4 py-2 max-sm:grid-cols-[28px_minmax(0,1fr)_36px]"
          :class="{ 'bg-elevated': dragging === item.id || lifted?.id === item.id }"
          :data-status-row="item.id"
          :draggable="dragging === item.id || undefined"
          @dragover="dragOver($event, item.id)"
          @drop.prevent
        >
          <button
            type="button"
            class="mt-1 grid size-7 cursor-grab place-items-center rounded-md text-dimmed hover:bg-elevated focus-visible:outline-2 focus-visible:outline-primary"
            :aria-label="$t('projects.statuses.reorder', { name: item.name })"
            aria-describedby="statuses-help"
            :aria-pressed="lifted?.id === item.id"
            data-status-grip
            @mousedown="dragging = item.id"
            @keydown="handleKey($event, item.id)"
            @blur="cancelLift"
            @dragstart="dragStart($event, item.id)"
            @dragend="dragEnd"
          >
            <UIcon
              name="i-tabler-grip-vertical"
              class="size-4"
            />
          </button>
          <div class="flex min-w-0 flex-col gap-1">
            <div class="flex items-center gap-2">
              <UIcon
                :name="CATEGORY_ICONS[item.category]"
                class="size-3.5 shrink-0 text-muted"
                aria-hidden="true"
              />
              <input
                v-model="draft(item).name"
                maxlength="40"
                autocomplete="off"
                :aria-label="$t('projects.statuses.nameOf', { name: item.name })"
                :aria-invalid="!!draft(item).error"
                :aria-describedby="`status-${item.id}-error`"
                class="h-8 min-w-0 flex-1 rounded-lg border border-default bg-default px-2.5 text-sm text-highlighted aria-invalid:border-error"
                data-status-name
                @input="draft(item).error = undefined"
                @keydown.enter.prevent="saveName(item)"
                @keydown.esc.prevent="revertName(item)"
                @blur="saveName(item)"
              >
            </div>
            <span
              :id="`status-${item.id}-error`"
              role="alert"
              class="text-xs text-error empty:hidden"
              data-status-name-error
            >{{ draft(item).error }}</span>
          </div>
          <select
            :value="item.category"
            :aria-label="$t('projects.statuses.categoryOf', { name: item.name })"
            class="h-8 rounded-lg border border-default bg-default px-2 text-sm text-highlighted max-sm:hidden"
            data-status-category
            @change="patch(item, { category: ($event.target as HTMLSelectElement).value as CardStatus })"
          >
            <option
              v-for="category in categories"
              :key="category.value"
              :value="category.value"
            >
              {{ category.label }}
            </option>
          </select>
          <span
            class="mt-1.5 text-xs text-dimmed max-sm:hidden"
            data-status-count
          >{{ $t('projects.statuses.cardCount', { count: item.cardCount }, item.cardCount) }}</span>
          <UButton
            icon="i-tabler-trash"
            color="neutral"
            variant="ghost"
            size="sm"
            aria-haspopup="dialog"
            :aria-label="$t('projects.statuses.delete', { name: item.name })"
            data-status-delete
            @click="askDelete(item)"
          />
        </li>
      </ol>
      <p
        class="sr-only"
        role="status"
        aria-live="assertive"
        data-status-announce
      >
        {{ announcement }}
      </p>
    </section>

    <form
      class="flex flex-wrap items-start gap-4 rounded-xl border border-default bg-muted p-4"
      :aria-label="$t('projects.statuses.add')"
      novalidate
      data-status-create
      @submit.prevent="create"
    >
      <div class="flex flex-[1_1_200px] flex-col gap-1.5">
        <label
          for="status-new-name"
          class="text-[13px] font-medium"
        >{{ $t('projects.statuses.addName') }}</label>
        <input
          id="status-new-name"
          v-model="newName"
          maxlength="40"
          autocomplete="off"
          :placeholder="$t('projects.statuses.namePlaceholder')"
          :aria-invalid="!!createError"
          aria-describedby="status-new-name-error"
          class="h-[38px] rounded-lg border border-default bg-default px-2.5 text-sm text-highlighted aria-invalid:border-error"
          data-status-new-name
          @input="createError = undefined"
        >
        <span
          id="status-new-name-error"
          role="alert"
          class="text-xs text-error empty:hidden"
          data-status-new-name-error
        >{{ createError }}</span>
      </div>
      <div class="flex flex-col gap-1.5">
        <label
          for="status-new-category"
          class="text-[13px] font-medium"
        >{{ $t('projects.statuses.category') }}</label>
        <select
          id="status-new-category"
          v-model="newCategory"
          class="h-[38px] rounded-lg border border-default bg-default px-2 text-sm text-highlighted"
          data-status-new-category
        >
          <option
            v-for="category in categories"
            :key="category.value"
            :value="category.value"
          >
            {{ category.label }}
          </option>
        </select>
      </div>
      <UButton
        type="submit"
        icon="i-tabler-plus"
        class="mt-6"
        :loading="creating"
        data-status-create-submit
      >
        {{ $t('projects.statuses.add') }}
      </UButton>
    </form>

    <UModal
      v-model:open="deleteOpen"
      :title="$t('projects.statuses.deleteTitle', { name: deleting?.name ?? '' })"
      :description="deleting?.cardCount
        ? $t('projects.statuses.deleteHolds', { count: deleting.cardCount, name: deleting.name }, deleting.cardCount)
        : $t('projects.statuses.deleteEmpty')"
      :dismissible="!deletePending"
      :content="{ onCloseAutoFocus: (event: Event) => event.preventDefault() }"
    >
      <template #body>
        <form
          class="space-y-4"
          data-status-delete-form
          @submit.prevent="confirmDelete"
        >
          <label
            v-if="deleting?.cardCount"
            class="flex flex-col gap-1.5 text-sm font-medium text-highlighted"
          >
            {{ $t('projects.statuses.moveCardsTo') }}
            <select
              v-model="moveTarget"
              class="h-9 w-full rounded-lg border border-default bg-default px-2.5 text-sm text-highlighted"
              :disabled="deletePending"
              data-status-move-to
            >
              <option
                v-for="target in targets"
                :key="target.id"
                :value="target.id"
              >
                {{ target.name }}
              </option>
            </select>
          </label>
          <div class="flex justify-end gap-2">
            <UButton
              color="neutral"
              variant="ghost"
              :disabled="deletePending"
              @click="deleting = undefined"
            >
              {{ $t('projects.statuses.cancel') }}
            </UButton>
            <UButton
              type="submit"
              color="error"
              :loading="deletePending"
              data-status-delete-confirm
            >
              {{ deleting?.cardCount ? $t('projects.statuses.deleteMove', { count: deleting.cardCount }, deleting.cardCount) : $t('projects.statuses.deleteConfirm') }}
            </UButton>
          </div>
        </form>
      </template>
    </UModal>
  </div>
</template>
