<script setup lang="ts">
import { allowsParent, type CardPriority } from '#shared/constants/card'
import type { CardSummaryResponse } from '#shared/contracts/card'
import { useProjectStore } from '~/stores/project'

const props = defineProps<{
  projectId: string
  epicKey: string
  /** The epic's card type: only Main types that allow it are offered. */
  epicTypeId?: string
  issues: CardSummaryResponse[]
  /** Inside an expanded epic row of the epics page: no heading or progress, the add control becomes a labelled button below the list. */
  embedded?: boolean
  /** An archived epic takes no new issues: the add control is hidden. */
  readOnly?: boolean
}>()

const MAX_OPTIONS = 8
const { t } = useI18n()
const toast = useToast()
const store = useProjectStore()
const issueLink = useContextualCardLink()
const uid = useId()
const listboxId = `${uid}-listbox`
const optionId = (index: number) => `${uid}-option-${index}`
const { types } = useMainCardTypes(props.projectId)
const allowed = computed(() => types.value.filter(type => !type.archived && (!props.epicTypeId || allowsParent(type, props.epicTypeId))))
const typeOf = (issue: CardSummaryResponse) => types.value.find(type => type.id === issue.cardType?.id)
const completed = computed(() => props.issues.filter(issue => issue.status === 'done').length)
const completion = computed(() => props.issues.length ? completed.value / props.issues.length * 100 : 0)

const adding = ref(false)
const query = ref('')
const active = ref(-1)
const estimate = ref<number | null>(null)
const dueDate = ref<string | null>(null)
const priority = ref<CardPriority>(null)
const cardTypeId = ref<string | null>(null)
const pending = ref(false)
const input = ref<HTMLInputElement>()
const addButton = ref<{ $el: HTMLElement }>()

// Open issues of this project that are not in this epic yet (the backlog list; done issues are not in it).
const candidates = computed(() => {
  const needle = query.value.trim().toLowerCase()
  const linked = new Set(props.issues.map(issue => issue.id))
  return store.cards
    .filter(item => item.type === 'issue' && !linked.has(item.id))
    .filter(item => !props.epicTypeId || !typeOf(item) || allowsParent(typeOf(item)!, props.epicTypeId))
    .filter(item => !needle || item.title.toLowerCase().includes(needle) || item.key.toLowerCase().includes(needle))
    .slice(0, MAX_OPTIONS)
})
const title = computed(() => query.value.trim())
const optionCount = computed(() => candidates.value.length + (title.value ? 1 : 0))

watch(query, () => {
  active.value = -1
})

// The candidates are only loaded once the dropdown opens; closing resets the field.
watch(adding, async (open) => {
  if (!open) {
    cardTypeId.value = null
    estimate.value = null
    dueDate.value = null
    priority.value = null
    query.value = ''
    active.value = -1
    return
  }
  try {
    await store.load(props.projectId)
  } catch {
    showError('load')
  }
})

// Focus goes back to the add button however the dropdown closed (Escape or a click outside).
function onCloseAutoFocus(event: Event) {
  event.preventDefault()
  addButton.value?.$el.focus()
}

function optionClass(index: number) {
  return active.value === index ? 'bg-tint shadow-[inset_2px_0_0_var(--ui-primary)]' : 'hover:bg-accented'
}

function showError(kind: 'load' | 'link' | 'create' | 'remove') {
  toast.add({
    title: t(`projects.epics.issues.${kind}Error.title`),
    description: t(`projects.epics.issues.${kind}Error.description`),
    color: 'error'
  })
}

async function link(issue: CardSummaryResponse) {
  if (pending.value) return
  pending.value = true
  try {
    await store.assignEpic(issue.key, props.epicKey)
    query.value = ''
  } catch {
    showError('link')
  } finally {
    pending.value = false
    void nextTick(() => input.value?.focus())
  }
}

async function remove(issue: CardSummaryResponse) {
  try {
    await store.assignEpic(issue.key, null)
  } catch {
    showError('remove')
  }
}

const estimatePicker = useTemplateRef('estimatePicker')

async function create() {
  if (estimatePicker.value?.invalid) return
  if (pending.value || !title.value) return
  pending.value = true
  try {
    await store.createCard(props.projectId, {
      title: title.value,
      backlogSection: 'inbox',
      epicKey: props.epicKey,
      // The server's default is the first Main type, which may not allow this epic.
      ...((cardTypeId.value ?? allowed.value[0]?.id) && { cardTypeId: cardTypeId.value ?? allowed.value[0]!.id }),
      estimate: estimate.value,
      dueDate: dueDate.value,
      priority: priority.value
    })
    cardTypeId.value = null
    estimate.value = null
    dueDate.value = null
    priority.value = null
    query.value = ''
  } catch {
    showError('create')
  } finally {
    pending.value = false
    void nextTick(() => input.value?.focus())
  }
}

function choose(index: number) {
  const issue = candidates.value[index]
  return issue ? link(issue) : create()
}

function onKeydown(event: KeyboardEvent) {
  const count = optionCount.value
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault()
    if (!count) return
    const step = event.key === 'ArrowDown' ? 1 : -1
    active.value = (active.value + step + (active.value < 0 && step < 0 ? count : 0)) % count
  } else if (event.key === 'Enter') {
    event.preventDefault()
    if (active.value >= 0) void choose(active.value)
    else void create()
  }
}
</script>

<template>
  <section
    class="flex flex-col gap-2"
    :aria-labelledby="embedded ? undefined : 'epic-issues-heading'"
    :aria-label="embedded ? $t('projects.epics.issues.listLabel', { key: epicKey }) : undefined"
    data-card-epic-issues
  >
    <div
      class="flex items-center"
      :class="embedded ? 'order-last gap-2' : 'gap-3'"
    >
      <h2
        v-if="!embedded"
        id="epic-issues-heading"
        class="text-xs/[18px] font-semibold tracking-[0.06em] text-dimmed uppercase"
      >
        {{ $t('projects.epics.issues.heading') }}
      </h2>
      <template v-if="issues.length && !embedded">
        <span class="text-xs tabular-nums text-muted">
          {{ $t('projects.epics.issues.progressCount', { done: completed, total: issues.length }) }}
        </span>
        <span
          class="h-1 max-w-[200px] flex-1 overflow-hidden rounded-sm bg-track"
          role="img"
          :aria-label="$t('projects.epics.issues.progress', { done: completed, total: issues.length })"
        >
          <span
            class="block h-full rounded-sm bg-bar transition-[width]"
            :style="{ width: `${completion}%` }"
          />
        </span>
      </template>
      <UPopover
        v-if="!readOnly"
        v-model:open="adding"
        :content="{ align: 'end', side: 'bottom', sideOffset: 6, collisionPadding: 12, onCloseAutoFocus }"
        :ui="{ content: 'w-80 max-w-[calc(100vw-1.5rem)] p-1 bg-elevated rounded-[10px] shadow-md' }"
      >
        <UButton
          v-if="embedded"
          ref="addButton"
          color="neutral"
          variant="outline"
          class="h-[30px] rounded-lg px-3 text-[13px] font-medium text-highlighted"
          :aria-label="$t('projects.epics.issues.add', { key: epicKey })"
          data-epic-issue-add
        >
          {{ $t('projects.epics.issues.link') }}
        </UButton>
        <UButton
          v-else
          ref="addButton"
          icon="i-tabler-plus"
          color="neutral"
          variant="ghost"
          class="ms-auto size-7 justify-center p-0 text-dimmed"
          :ui="{ leadingIcon: 'size-3.5' }"
          :aria-label="$t('projects.epics.issues.add', { key: epicKey })"
          data-epic-issue-add
        />
        <template #content>
          <div data-epic-issue-menu>
            <div class="flex min-h-[38px] items-center gap-2.5 px-2">
              <UIcon
                name="i-tabler-search"
                class="size-4 shrink-0 text-dimmed"
                aria-hidden="true"
              />
              <input
                ref="input"
                v-model="query"
                type="text"
                role="combobox"
                autocomplete="off"
                aria-autocomplete="list"
                aria-expanded="true"
                :aria-controls="listboxId"
                :aria-activedescendant="active >= 0 ? optionId(active) : undefined"
                class="min-w-0 flex-1 bg-transparent text-sm text-highlighted outline-none placeholder:text-dimmed"
                :placeholder="$t('projects.epics.issues.placeholder')"
                :aria-label="$t('projects.epics.issues.placeholder')"
                :aria-busy="pending"
                @keydown="onKeydown"
              >
            </div>
            <div class="flex flex-wrap items-center gap-2 px-2 py-1 text-xs text-muted">
              {{ $t('cards.kind.newIssue') }}
              <CardTypePicker
                v-model="cardTypeId"
                :parent-type-id="epicTypeId"
                :project-id="props.projectId"
                compact
                :disabled="pending"
              />
              <CardPriorityPicker
                v-model="priority"
                compact
                :disabled="pending"
              />
              <CardEstimatePicker
                ref="estimatePicker"
                v-model="estimate"
                :disabled="pending"
              />
              <CardDuePicker
                v-model="dueDate"
                :disabled="pending"
              />
            </div>
            <ul
              :id="listboxId"
              role="listbox"
              :aria-label="$t('projects.epics.issues.options')"
              class="flex max-h-72 flex-col overflow-y-auto border-t border-default pt-1"
            >
              <li
                v-for="(item, index) in candidates"
                :id="optionId(index)"
                :key="item.id"
                role="option"
                :aria-selected="active === index"
                class="flex min-h-[38px] cursor-pointer items-center gap-2.5 rounded-lg px-2 text-sm/[21px] text-highlighted"
                :class="optionClass(index)"
                data-epic-issue-option
                @mousedown.prevent
                @click="link(item)"
              >
                <CardStatusIcon
                  :status="item.status"
                  size="size-4"
                />
                <CardKey :card-key="item.key" />
                <span
                  class="min-w-0 flex-1 truncate"
                  :class="{ 'font-medium': active === index }"
                >{{ item.title }}</span>
                <CardEpicLabel
                  v-if="item.epic && active !== index"
                  :epic="item.epic"
                  class="max-w-[40%] shrink-0"
                />
                <kbd
                  v-if="active === index"
                  class="ms-auto shrink-0 rounded-[4px] border border-current px-[5px] text-[11px]/[18px] text-primary"
                  aria-hidden="true"
                  data-enter-hint
                >Enter</kbd>
              </li>
              <li
                v-if="title"
                :id="optionId(candidates.length)"
                role="option"
                :aria-selected="active === candidates.length"
                class="flex min-h-[38px] cursor-pointer items-center gap-2.5 rounded-lg px-2 text-sm/[21px] text-highlighted"
                :class="optionClass(candidates.length)"
                data-epic-issue-create
                @mousedown.prevent
                @click="create"
              >
                <UIcon
                  name="i-tabler-plus"
                  class="size-4 shrink-0 text-dimmed"
                  aria-hidden="true"
                />
                <span
                  class="min-w-0 flex-1 truncate"
                  :class="{ 'font-medium': active === candidates.length }"
                >{{ $t('projects.epics.issues.create', { title }) }}</span>
                <kbd
                  v-if="active === candidates.length"
                  class="ms-auto shrink-0 rounded-[4px] border border-current px-[5px] text-[11px]/[18px] text-primary"
                  aria-hidden="true"
                  data-enter-hint
                >Enter</kbd>
              </li>
            </ul>
            <p
              v-if="!optionCount"
              class="px-2 py-2 text-[13px] text-dimmed"
            >
              {{ $t('projects.epics.issues.noCandidates') }}
            </p>
          </div>
        </template>
      </UPopover>
      <slot name="actions" />
    </div>

    <p
      v-if="!issues.length"
      class="text-[13px] text-dimmed"
    >
      {{ $t(embedded ? 'projects.epics.issues.emptyShort' : 'projects.epics.issues.empty') }}
    </p>

    <div
      v-if="issues.length"
      class="flex flex-col rounded-xl border border-default bg-elevated p-1"
    >
      <ol
        v-if="issues.length"
        class="flex flex-col"
      >
        <li
          v-for="issue in issues"
          :key="issue.id"
          class="group flex min-h-[38px] items-center gap-2.5 rounded-lg pe-2 hover:bg-wash"
        >
          <NuxtLink
            :to="issueLink(issue.key)"
            class="flex min-h-[38px] min-w-0 flex-1 items-center gap-2.5 rounded-lg ps-2 text-sm/[21px] focus-visible:outline-2 focus-visible:outline-primary"
            :class="issue.status === 'done' ? 'text-muted' : 'text-highlighted'"
          >
            <CardStatusIcon
              :status="issue.status"
              size="size-4"
            />
            <CardKey :card-key="issue.key" />
            <span class="min-w-0 flex-1 break-words">{{ issue.title }}<span class="text-[0px]">, {{ issue.statusName }}</span></span>
            <CardAssigneeStack
              :assignees="issue.assignees"
            />
            <UIcon
              name="i-tabler-chevron-right"
              class="size-3.5 shrink-0 text-dimmed opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 max-sm:hidden"
              aria-hidden="true"
            />
          </NuxtLink>
          <UButton
            icon="i-tabler-x"
            color="neutral"
            variant="ghost"
            size="xs"
            class="size-6 shrink-0 p-1 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100"
            :aria-label="$t('projects.epics.issues.remove', { key: issue.key })"
            data-epic-issue-remove
            @click="remove(issue)"
          />
        </li>
      </ol>
    </div>
  </section>
</template>
