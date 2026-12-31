<script setup lang="ts">
import { CARD_STATUSES } from '#shared/constants/card'
import type { CardResponse, CardSummaryResponse, UpdateCardInput } from '#shared/contracts/card'
import type { CustomFieldListResponse, CustomFieldResponse, CustomFieldValue } from '#shared/contracts/custom-field'
import type { SectionListResponse } from '#shared/contracts/section'
import { useProjectStore } from '~/stores/project'

const PAGE = 50
type Page = { items: CardSummaryResponse[], nextCursor?: string, matching: number, total: number }

const props = defineProps<{ projectId: string }>()
const emit = defineEmits<{ 'select': [key: string], 'new-issue': [] }>()
const { t, locale } = useI18n()
const toast = useToast()
const route = useRoute()
const store = useProjectStore()
const signals = useProjectSignals()
const today = useCalendarDay()
const phone = useIsPhone()
const cardLink = useContextualCardLink()
const { canEdit } = useProjectAccess()
const cardFilter = useCardFilters(props.projectId)
const { view, ready, sortBy, toggleColumn, reset } = useTableView(props.projectId)

const { data: fieldData, status: fieldStatus } = useLazyFetch<CustomFieldListResponse>(`/api/v1/projects/${props.projectId}/custom-fields`, {
  key: `field-filter-${props.projectId}`,
  server: false
})

const { data: sectionData, refresh: refreshSections } = useLazyFetch<SectionListResponse>(`/api/v1/projects/${props.projectId}/sections`, {
  key: `table-sections-${props.projectId}`,
  server: false
})
const sections = computed(() => sectionData.value?.items ?? [])
// Done issues stay in a completed sprint, which only `deleted` still names.
const sectionNames = computed(() => new Map([...sectionData.value?.deleted ?? [], ...sections.value].map(item => [item.key, item.name])))

const builtIn = computed(() => ['status', 'section', 'priority', 'estimate', 'dueDate'].map(id => ({ id, label: t(`projects.table.${id}`) })))
const fields = computed(() => fieldData.value?.items ?? [])
const fieldColumns = computed(() => fields.value.map(field => ({ id: field.id, label: field.name, field })))
const columns = computed<{ id: string, label: string, field?: CustomFieldResponse }[]>(() => [
  ...phone.value ? [] : [{ id: 'key', label: t('projects.table.key') }],
  { id: 'title', label: t('projects.table.titleColumn') },
  ...[...builtIn.value, ...fieldColumns.value].filter(column => !view.value.hidden.includes(column.id))
])
const numeric = (type?: string) => type === 'number' || type === 'currency'

// Search, as typed and as sent: a pause in typing sends it.
const search = ref('')
const query = ref('')
let typing: ReturnType<typeof setTimeout> | undefined
watch(search, (value) => {
  clearTimeout(typing)
  typing = setTimeout(() => {
    query.value = value.trim()
  }, 250)
})
onBeforeUnmount(() => clearTimeout(typing))
const searchInput = ref<HTMLInputElement>()
const shortcuts = useCharacterShortcut('/', () => searchInput.value?.focus())

const params = computed(() => {
  const { label, epic, status, cardType, assignee, section } = route.query
  return {
    label, epic, status, cardType, assignee, section,
    field: cardFilter.fieldFilters.value.map(fieldFilterEntry),
    q: query.value || undefined,
    sort: view.value.sort,
    direction: view.value.direction
  }
})

const items = ref<CardSummaryResponse[]>([])
const nextCursor = ref<string>()
const counts = ref({ matching: 0, total: 0 })
const loading = ref(true)
const failed = ref(false)
let request = 0
// Rows edited here keep their place until the sort or a filter changes.
const edited = new Set<string>()

const fetchPage = (limit: number, cursor?: string) => $fetch<Page>(`/api/v1/projects/${props.projectId}/cards/table`, {
  query: { ...params.value, limit, cursor }
})

/** Reads the first `count` rows again, or with `more` the next page. Only the latest request's answer is kept. */
async function load({ count = PAGE, more = false } = {}) {
  const current = ++request
  loading.value = true
  failed.value = false
  try {
    const rows = more ? [...items.value] : []
    let cursor = more ? nextCursor.value : undefined
    do {
      const page = await fetchPage(Math.min(more ? PAGE : count - rows.length, 100), cursor)
      if (current !== request) return
      rows.push(...page.items.filter(item => !rows.some(row => row.key === item.key)))
      cursor = page.nextCursor
      counts.value = { matching: page.matching, total: page.total }
    } while (!more && cursor && rows.length < count)
    items.value = more ? rows : keepInPlace(items.value, rows, edited)
    nextCursor.value = cursor
  } catch {
    if (current === request) failed.value = true
  } finally {
    if (current === request) loading.value = false
  }
}

// Field filters need the fields to be read first, or a filtered link would load unfiltered.
const startable = computed(() => ready.value && (fieldStatus.value === 'success' || fieldStatus.value === 'error'))
watch(() => startable.value && JSON.stringify(params.value), (next) => {
  if (!next) return
  edited.clear()
  editing.value = undefined
  void load()
}, { immediate: true })
// A change to a card, here or elsewhere: read the rows on screen again.
// ponytail: a change in any project reloads; fine until the live signal says which one.
watch([() => store.activityVersion, signals], () => {
  void refreshSections()
  if (startable.value) void load({ count: Math.max(items.value.length, PAGE) })
})

const filtering = computed(() => cardFilter.active.value || !!query.value)
function clearAll() {
  search.value = ''
  query.value = ''
  void cardFilter.clear()
}

const valueOf = (card: CardSummaryResponse, id: string) => card.customFields?.find(field => field.id === id)
const overdue = (card: CardSummaryResponse) => !!card.dueDate && dueDateState(card.dueDate, today.value, card.status === 'done') === 'late'
const ariaSort = (id: string) => view.value.sort !== id ? undefined : view.value.direction === 'asc' ? 'ascending' : 'descending'

// Editing: one cell at a time, saved through the store as on the issue page.
type Column = (typeof columns.value)[number]
const EDITABLE = ['status', 'priority', 'estimate', 'dueDate']
const editable = (column: Column) => canEdit.value && (EDITABLE.includes(column.id) || (!!column.field && column.field.type !== 'checkbox'))
const editing = ref<{ key: string, column: string }>()
const saving = ref<{ key: string, column: string }>()
const isCell = (cell: typeof editing.value, card: CardSummaryResponse, column: Column) => cell?.key === card.key && cell.column === column.id
const statuses = computed(() => store.statusesOf(props.projectId))
void store.loadStatuses(props.projectId).catch(() => undefined)

const patchRow = (key: string, patch: (row: CardSummaryResponse) => Partial<CardSummaryResponse>) => {
  items.value = items.value.map(row => row.key === key ? { ...row, ...patch(row) } : row)
}
function startEdit(card: CardSummaryResponse, column: Column) {
  if (saving.value) return
  edited.add(card.key)
  editing.value = { key: card.key, column: column.id }
}
async function update(key: string, column: string, input: Omit<UpdateCardInput, 'customFields'>) {
  saving.value = { key, column }
  try {
    const updated: CardResponse = await store.updateCard(key, input)
    patchRow(key, () => updated)
  } catch {
    toast.add({ title: t('cards.detail.updateError.title'), description: t('cards.detail.updateError.description'), color: 'error' })
  } finally {
    saving.value = undefined
  }
}
function savedField(key: string, field: CustomFieldResponse, value: CustomFieldValue | null) {
  patchRow(key, (row) => {
    const others = (row.customFields ?? []).filter(item => item.id !== field.id)
    const { id, name, type, currency, rangeOf } = field
    return { customFields: value === null ? others : [...others, { id, name, type, currency, rangeOf, archived: false, value }] }
  })
}
async function toggle(card: CardSummaryResponse, field: CustomFieldResponse, input: HTMLInputElement) {
  const value = input.checked
  edited.add(card.key)
  input.disabled = true
  try {
    await store.updateCardCustomField(card.key, field, value)
    savedField(card.key, field, value)
  } catch {
    input.checked = !value
    toast.add({ title: t('cards.detail.updateError.title'), description: t('cards.detail.updateError.description'), color: 'error' })
  } finally {
    input.disabled = false
  }
}

// The table is one Tab stop: arrows move between its cells, header row included.
const table = useTemplateRef<HTMLTableElement>('table')
const active = ref({ row: 1, cell: 0 })
const tabStop = (row: number, cell: number) =>
  Math.min(active.value.row, items.value.length) === row && Math.min(active.value.cell, columns.value.length - 1) === cell ? 0 : -1
function focusin(event: FocusEvent) {
  const cell = (event.target as HTMLElement).closest('th, td') as HTMLTableCellElement | null
  if (cell) active.value = { row: (cell.parentElement as HTMLTableRowElement).rowIndex, cell: cell.cellIndex }
}
const ARROWS: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }
function keydown(event: KeyboardEvent) {
  const cell = event.target as HTMLTableCellElement
  if (!cell.matches('th, td') || event.altKey || event.ctrlKey || event.metaKey) return
  const step = ARROWS[event.key]
  if (step) {
    event.preventDefault()
    const row = table.value?.rows[(cell.parentElement as HTMLTableRowElement).rowIndex + step[0]]
    row?.cells[cell.cellIndex + step[1]]?.focus()
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    const card = items.value[(cell.parentElement as HTMLTableRowElement).rowIndex - 1]
    const column = columns.value[cell.cellIndex]!
    if (card && editable(column)) startEdit(card, column)
    else cell.querySelector<HTMLElement>(column.field?.type === 'checkbox' ? 'input' : 'a, button')?.click()
  }
}
/** Closes the editor, and gives the cell its focus back unless the user went elsewhere. */
async function done(key: string, column: string) {
  if (editing.value?.key !== key || editing.value.column !== column) return
  const cell = table.value?.querySelector<HTMLElement>('[data-table-editing]')
  editing.value = undefined
  await nextTick()
  if (document.activeElement === document.body || cell?.contains(document.activeElement)) cell?.focus()
}

function clickCell(event: MouseEvent, card: CardSummaryResponse, column: Column) {
  // Clicks in a menu or popover bubble here through Vue though they are outside the cell.
  const target = event.target as HTMLElement
  if (!(event.currentTarget as HTMLElement).contains(target) || !editable(column)) return
  event.stopPropagation()
  if (!target.closest('a') && !isCell(editing.value, card, column)) startEdit(card, column)
}

// On a phone the editor opens in a bottom sheet.
const sheet = computed(() => {
  const card = phone.value ? items.value.find(row => row.key === editing.value?.key) : undefined
  const column = columns.value.find(item => item.id === editing.value?.column)
  return card && column ? { card, column } : undefined
})

// A click anywhere on the row opens the card, except on the row's own controls.
function openRow(event: MouseEvent, key: string) {
  if (!(event.target as HTMLElement).closest('a, button, input')) emit('select', key)
}

const columnsOpen = ref(false)
</script>

<template>
  <div data-project-table>
    <div class="mb-3 flex flex-wrap items-center gap-3">
      <ProjectsProjectViewSwitcher
        :project-id="projectId"
        class="max-md:w-full"
      />
      <label class="flex h-11 min-w-0 flex-1 items-center gap-2.5 rounded-[9px] border border-default bg-elevated px-2.5 text-[13px] text-dimmed focus-within:border-primary focus-within:ring-1 focus-within:ring-primary md:h-[34px] md:max-w-80">
        <UIcon
          name="i-tabler-search"
          class="size-3.5 shrink-0"
          aria-hidden="true"
        />
        <input
          ref="searchInput"
          v-model="search"
          type="search"
          :aria-label="$t('projects.table.searchLabel')"
          :placeholder="$t('projects.table.search')"
          :aria-keyshortcuts="shortcuts ? '/' : undefined"
          class="min-w-0 flex-1 text-highlighted outline-none placeholder:text-dimmed"
          data-table-search
          @keydown.esc="search = ''"
        >
        <UKbd
          v-if="shortcuts && !search"
          value="/"
          class="hidden md:inline-flex"
          aria-hidden="true"
        />
      </label>
      <ProjectsProjectCardFilter
        :project-id="projectId"
        :statuses="[...CARD_STATUSES]"
        :assignees="items.flatMap(card => card.assignees ?? [])"
        :sections="sections"
        no-archived
      />
      <UDrawer
        v-if="phone"
        v-model:open="columnsOpen"
        :title="$t('projects.table.columns')"
      >
        <UButton
          icon="i-tabler-columns"
          color="neutral"
          variant="outline"
          class="h-11 shrink-0 rounded-[9px] text-highlighted"
          :aria-label="$t('projects.table.columns')"
          data-table-columns
        />
        <template #body>
          <ProjectsProjectTableColumns
            :columns="builtIn"
            :fields="fieldColumns"
            :hidden="view.hidden"
            phone
            @toggle="toggleColumn"
          />
        </template>
        <template #footer>
          <div class="flex gap-2">
            <UButton
              color="neutral"
              variant="outline"
              class="h-12 flex-1 justify-center"
              data-table-columns-reset
              @click="reset()"
            >
              {{ $t('projects.table.reset') }}
            </UButton>
            <UButton
              class="h-12 flex-2 justify-center"
              @click="columnsOpen = false"
            >
              {{ $t('projects.table.done') }}
            </UButton>
          </div>
        </template>
      </UDrawer>
      <UPopover
        v-else
        :content="{ align: 'start', side: 'bottom', sideOffset: 6, collisionPadding: 12 }"
        :ui="{ content: 'w-70 max-h-(--reka-popover-content-available-height) overflow-y-auto p-1.5 bg-elevated rounded-[10px] shadow-md' }"
      >
        <UButton
          icon="i-tabler-columns"
          color="neutral"
          variant="outline"
          class="h-[34px] shrink-0 rounded-[9px] text-[13px] text-highlighted"
          data-table-columns
        >
          {{ $t('projects.table.columns') }}
        </UButton>
        <template #content>
          <ProjectsProjectTableColumns
            :columns="builtIn"
            :fields="fieldColumns"
            :hidden="view.hidden"
            @toggle="toggleColumn"
          />
          <div class="mt-1 flex items-center gap-2 border-t border-default ps-2 pt-1">
            <span class="flex-1 text-xs text-dimmed">{{ $t('projects.table.remembered') }}</span>
            <UButton
              color="neutral"
              variant="ghost"
              size="sm"
              data-table-columns-reset
              @click="reset()"
            >
              {{ $t('projects.table.reset') }}
            </UButton>
          </div>
        </template>
      </UPopover>
    </div>

    <ProjectsProjectFilterSummary
      v-if="cardFilter.active.value"
      :project-id="projectId"
      :assignees="items.flatMap(card => card.assignees ?? [])"
      :sections="sections"
    />

    <UAlert
      v-if="failed"
      color="error"
      :description="$t('projects.table.loadError')"
      :actions="[{ label: $t('projects.table.retry'), color: 'neutral', variant: 'outline', onClick: () => { load() } }]"
      role="alert"
      class="mb-3"
    />
    <div
      v-if="!items.length && loading"
      class="flex flex-col gap-2"
      aria-busy="true"
    >
      <USkeleton
        v-for="index in 5"
        :key="index"
        class="h-10 w-full"
      />
    </div>
    <div
      v-else-if="!items.length && !failed"
      class="flex flex-col items-center gap-3 py-12 text-center text-sm text-muted"
      data-table-empty
    >
      <p class="font-semibold text-highlighted">
        {{ $t(filtering ? 'projects.table.noMatchTitle' : 'projects.table.emptyTitle') }}
      </p>
      <p>{{ $t(filtering ? 'projects.table.noMatchText' : 'projects.table.emptyText') }}</p>
      <UButton
        v-if="filtering"
        color="neutral"
        variant="outline"
        size="sm"
        data-table-clear
        @click="clearAll()"
      >
        {{ $t('cards.filters.clear') }}
      </UButton>
      <UButton
        v-else-if="canEdit"
        icon="i-tabler-plus"
        data-table-new-issue
        @click="emit('new-issue')"
      >
        {{ $t('projects.detail.newIssue') }}
        <UKbd
          value="C"
          variant="onPrimary"
          class="hidden sm:inline-flex"
          aria-hidden="true"
        />
      </UButton>
    </div>
    <div
      v-else-if="items.length"
      class="overflow-x-auto rounded-xl border border-default bg-elevated max-md:-me-4 max-md:rounded-e-none max-md:border-e-0"
    >
      <table
        ref="table"
        role="grid"
        class="w-full border-collapse text-[13px] whitespace-nowrap"
        :aria-label="$t('projects.table.label')"
        @focusin="focusin"
        @keydown="keydown"
      >
        <thead>
          <tr class="border-b border-default">
            <th
              v-for="(column, index) in columns"
              :key="column.id"
              scope="col"
              :tabindex="tabStop(0, index)"
              class="h-10 px-3 text-start focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
              :class="[phone && column.id === 'title' && 'sticky start-0 z-1 bg-elevated', numeric(column.field?.type) && 'text-end']"
              :aria-sort="ariaSort(column.id)"
            >
              <button
                type="button"
                tabindex="-1"
                class="inline-flex cursor-pointer items-center gap-1 text-xs font-semibold hover:text-highlighted focus-visible:outline-2 focus-visible:outline-primary"
                :class="view.sort === column.id ? 'text-highlighted' : 'text-muted'"
                :data-table-sort="column.label"
                @click="sortBy(column.id)"
              >
                {{ column.label }}
                <UIcon
                  v-if="view.sort === column.id"
                  :name="view.direction === 'asc' ? 'i-tabler-arrow-up' : 'i-tabler-arrow-down'"
                  class="size-3"
                  aria-hidden="true"
                />
              </button>
            </th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="(card, rowIndex) in items"
            :key="card.id"
            class="cursor-pointer border-b border-default last:border-b-0 hover:bg-tint"
            :data-table-row="card.key"
            @click="openRow($event, card.key)"
          >
            <component
              :is="column.id === 'title' ? 'th' : 'td'"
              v-for="(column, index) in columns"
              :key="column.id"
              :scope="column.id === 'title' ? 'row' : undefined"
              :tabindex="tabStop(rowIndex + 1, index)"
              class="h-11 px-3 text-start font-normal text-default focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
              :class="[phone && column.id === 'title' && 'sticky start-0 z-1 bg-elevated', numeric(column.field?.type) && 'text-end tabular-nums']"
              :data-table-cell="column.label"
              :data-table-editing="isCell(editing, card, column) || undefined"
              @click="clickCell($event, card, column)"
            >
              <ProjectsProjectTableEditor
                v-if="!phone && isCell(editing, card, column)"
                :card="card"
                :column="column"
                :statuses="statuses"
                :on-update="input => update(card.key, column.id, input)"
                :on-saved="value => savedField(card.key, column.field!, value)"
                :on-done="() => done(card.key, column.id)"
              />
              <UIcon
                v-else-if="isCell(saving, card, column)"
                name="i-tabler-loader-2"
                class="size-3.5 animate-spin text-dimmed"
              />
              <NuxtLink
                v-else-if="column.id === 'key'"
                :to="cardLink(card.key)"
                :data-card-key="card.key"
                tabindex="-1"
                class="hover:underline"
                @click.exact.prevent="emit('select', card.key)"
              >
                <CardKey :card-key="card.key" />
              </NuxtLink>
              <div
                v-else-if="column.id === 'title'"
                class="flex w-44 flex-col md:w-auto md:max-w-80 md:min-w-48"
              >
                <NuxtLink
                  v-if="phone"
                  :to="cardLink(card.key)"
                  :data-card-key="card.key"
                  tabindex="-1"
                  @click.exact.prevent="emit('select', card.key)"
                >
                  <CardKey :card-key="card.key" />
                </NuxtLink>
                <NuxtLink
                  :to="cardLink(card.key)"
                  :title="card.title"
                  tabindex="-1"
                  class="truncate text-highlighted hover:underline"
                  @click.exact.prevent="emit('select', card.key)"
                >
                  {{ card.title }}
                </NuxtLink>
              </div>
              <span
                v-else-if="column.id === 'status'"
                class="inline-flex h-6 items-center gap-1.5 rounded-md px-2 text-xs"
                :class="STATUS_PILL[card.status]"
              >
                <CardStatusIcon :status="card.status" />
                {{ card.statusName }}
              </span>
              <span v-else-if="column.id === 'section'">{{ sectionNames.get(card.backlogSection) }}</span>
              <span
                v-else-if="column.id === 'priority' && card.priority"
                class="inline-flex items-center gap-1.5"
              >
                <CardPriorityIcon :priority="card.priority" />
                {{ $t(`cards.priority.${card.priority}`) }}
              </span>
              <CardEstimate
                v-else-if="column.id === 'estimate' && card.estimate !== null && card.estimate !== undefined"
                :points="card.estimate"
              />
              <span
                v-else-if="column.id === 'dueDate' && card.dueDate"
                :class="overdue(card) && 'font-medium text-error'"
              >
                <span
                  v-if="overdue(card)"
                  class="sr-only"
                >{{ $t('projects.table.overdue') }} </span>
                <time :datetime="card.dueDate">{{ formatDate(card.dueDate, locale, 'UTC') }}</time>
              </span>
              <input
                v-else-if="column.field?.type === 'checkbox'"
                type="checkbox"
                class="size-3.5 accent-(--ui-primary)"
                :checked="!!valueOf(card, column.id)"
                :aria-label="`${column.label}, ${card.key}`"
                :disabled="!canEdit"
                tabindex="-1"
                @change="toggle(card, column.field, $event.target as HTMLInputElement)"
              >
              <template v-else-if="column.field && valueOf(card, column.id)">
                <a
                  v-if="column.field.type === 'url'"
                  :href="String(valueOf(card, column.id)!.value)"
                  target="_blank"
                  rel="noopener noreferrer"
                  tabindex="-1"
                  class="text-primary hover:underline"
                >{{ fieldValueText(valueOf(card, column.id)!, locale, t) }}</a>
                <span
                  v-else
                  class="inline-block max-w-60 truncate align-middle"
                  :title="String(valueOf(card, column.id)!.value)"
                >{{ fieldValueText(valueOf(card, column.id)!, locale, t) }}</span>
              </template>
              <span
                v-else
                class="text-dimmed"
              >
                <span aria-hidden="true">–</span>
                <span class="sr-only">{{ $t('projects.table.empty') }}</span>
              </span>
            </component>
          </tr>
        </tbody>
      </table>
      <div
        v-if="canEdit"
        class="sticky start-0 flex flex-wrap items-center gap-1 border-t border-default px-3 py-1.5 text-[11px] text-dimmed max-md:hidden"
        data-table-keys
      >
        <UKbd value="←" /><UKbd value="↑" /><UKbd value="↓" /><UKbd value="→" /> {{ $t('cards.customFields.move') }}
        <UKbd
          value="↵"
          class="ms-2"
        /> {{ $t('projects.table.keys.edit') }}
        <UKbd
          value="Esc"
          class="ms-2"
        /> {{ $t('cards.customFields.cancel') }}
        <UKbd
          value="Space"
          class="ms-2"
        /> {{ $t('projects.table.keys.toggle') }}
      </div>
      <div class="sticky start-0 flex items-center justify-between gap-2 border-t border-default px-3 py-1.5 text-[13px] text-muted max-md:flex-col md:min-h-11">
        <span
          class="tabular-nums"
          data-table-count
        >{{ filtering
          ? $t('projects.table.countFiltered', { shown: items.length, matching: counts.matching, total: counts.total })
          : $t('projects.table.count', { shown: items.length, total: counts.total }, counts.total) }}</span>
        <UButton
          v-if="nextCursor"
          color="neutral"
          variant="outline"
          class="justify-center max-md:h-11 max-md:w-full"
          :loading="loading"
          data-table-more
          @click="load({ more: true })"
        >
          {{ $t('projects.table.loadMore', { count: PAGE }) }}
        </UButton>
      </div>
    </div>
    <UDrawer
      v-if="phone"
      :open="!!sheet"
      :title="sheet?.column.label"
      :description="sheet && `${sheet.card.key} ${sheet.card.title}`"
      @update:open="!$event && (editing = undefined)"
    >
      <template #body>
        <ProjectsProjectTableEditor
          v-if="sheet"
          :key="`${sheet.card.key} ${sheet.column.id}`"
          :card="sheet.card"
          :column="sheet.column"
          :statuses="statuses"
          phone
          :on-update="input => update(sheet!.card.key, sheet!.column.id, input)"
          :on-saved="value => savedField(sheet!.card.key, sheet!.column.field!, value)"
          :on-done="() => done(sheet!.card.key, sheet!.column.id)"
        />
      </template>
    </UDrawer>
  </div>
</template>
