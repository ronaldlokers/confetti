<script setup lang="ts">
import type { CardDetailResponse, UpdateCardInput } from '#shared/contracts/card'
import { useProjectStore } from '~/stores/project'

const props = defineProps<{ card: CardDetailResponse, panel?: boolean }>()
const { t, locale } = useI18n()
const timeZone = useTimeZone()
const toast = useToast()
const projectStore = useProjectStore()
const route = useRoute()
const currentCard = computed(() => projectStore.cardDetailByKey(props.card.key) ?? props.card)
const waitingOn = computed(() => currentCard.value.blockers?.filter(blocker => blocker.active) ?? [])
// Live updates and loading keep the card on screen current, wherever it is shown.
watch(() => props.card.key, key => (projectStore.openCardKey = key), { immediate: true })
onBeforeUnmount(() => {
  if (projectStore.openCardKey === props.card.key) projectStore.openCardKey = undefined
})
const editingTitle = ref(false)
const titleDraft = ref('')
// What the drafts started from: saving an untouched draft must not undo a change someone else made meanwhile.
let titleBefore = ''
let descriptionBefore: string | null = null
const editingDescription = ref(false)
const descriptionDraft = ref('')
const updating = ref(false)
const allTasksDone = computed(() => currentCard.value.tasks.length > 0
  && currentCard.value.tasks.every(task => task.status === 'done'))
// Archived cards are read-only except Restore and Delete: the fieldsets below disable every control in them.
// An archived project, or a Viewer, makes all its cards read-only, with nothing to restore or delete here.
const { role, canEdit, canManage } = useProjectAccess()
const viewer = computed(() => role.value === 'viewer')
const projectReadOnly = computed(() => !canEdit.value)
const archived = computed(() => !!currentCard.value.archivedAt || projectReadOnly.value)
const archive = useCardArchive()
// On a phone the properties below status and assignees sit behind "Details", so the description comes first.
const detailsOpen = ref(false)
watch(() => props.card.key, () => (detailsOpen.value = false))
const detailsSummary = computed(() => {
  const { issueKind, priority, dueDate, estimate } = currentCard.value
  return [
    issueKind && t(`cards.kind.${issueKind}`),
    priority && t(`cards.priority.${priority}`),
    dueDate && formatDate(dueDate, locale.value, 'UTC'),
    estimate && t('cards.activity.createdPoints', { points: estimate }, estimate)
  ].filter(Boolean).join(' · ')
})
// The details split into several lists around the custom Fields block, each laid out alike.
// The panel and, from `md`, the page put a label above its value. Otherwise (mobile) the label sits in front, at the top, level
// with the first row of its value (rows are at least 32px tall: `leading-8`).
const listClass = computed(() => props.panel
  ? 'grid grid-cols-1'
  : 'grid grid-cols-[88px_minmax(0,1fr)] items-center gap-y-2.5 [&_dt]:self-start [&_dt]:leading-8 md:grid-cols-1 md:items-stretch md:gap-y-0 md:[&_dt]:self-auto md:[&_dt]:leading-[inherit]')

function cardLink(key: string) {
  if (!route.path.startsWith('/projects/')) return `/cards/${key}`
  return {
    path: route.path.endsWith('/board') ? route.path : `/projects/${currentCard.value.project.id}/backlog`,
    query: { ...route.query, card: key }
  }
}

function startTitleEditing() {
  if (archived.value) return
  titleDraft.value = titleBefore = currentCard.value.title
  editingTitle.value = true
}

const titleHeading = useTemplateRef('titleHeading')
const descriptionButton = useTemplateRef('descriptionButton')

function cancelTitleEditing() {
  editingTitle.value = false
  titleDraft.value = ''
  void nextTick(() => titleHeading.value?.focus())
}

function startDescriptionEditing() {
  if (archived.value) return
  descriptionBefore = currentCard.value.description
  descriptionDraft.value = descriptionBefore ?? ''
  editingDescription.value = true
}

function cancelDescriptionEditing() {
  editingDescription.value = false
  descriptionDraft.value = ''
  void nextTick(() => descriptionButton.value?.focus())
}

async function updateCard(input: UpdateCardInput) {
  if (updating.value) return

  updating.value = true

  try {
    await projectStore.updateCard(currentCard.value.key, input)
    return true
  } catch {
    toast.add({
      title: t('cards.detail.updateError.title'),
      description: t('cards.detail.updateError.description'),
      color: 'error'
    })
    return false
  } finally {
    updating.value = false
  }
}

async function saveDescription() {
  const description = descriptionDraft.value.trim() || null

  if (description === descriptionBefore) {
    cancelDescriptionEditing()
    return
  }

  if (await updateCard({ description })) {
    cancelDescriptionEditing()
  }
}

async function saveTitle() {
  const title = titleDraft.value.trim()
  if (!title) return

  if (title === titleBefore) {
    cancelTitleEditing()
    return
  }

  if (await updateCard({ title })) {
    cancelTitleEditing()
  }
}

async function updateStatus(statusId: string) {
  if (statusId === currentCard.value.statusId) return
  await updateCard({ status: statusId })
}

// The project's own statuses, in board order; the menu offers the same ones as the board columns.
const statuses = computed(() => projectStore.statusesOf(currentCard.value.project.id))
void projectStore.loadStatuses(currentCard.value.project.id).catch(() => undefined)

async function updateBacklogSection(backlogSection: string) {
  if (currentCard.value.status === 'done'
    || backlogSection === currentCard.value.backlogSection
    || updating.value) return

  updating.value = true

  try {
    await projectStore.moveCard(currentCard.value.key, {
      backlogSection,
      beforeCardKey: null
    })
  } catch {
    toast.add({
      title: t('cards.detail.moveError.title'),
      description: t('cards.detail.moveError.description'),
      color: 'error'
    })
  } finally {
    updating.value = false
  }
}

const statusItems = computed(() => statusMenuItems(statuses.value, currentCard.value, updating.value, updateStatus))

const MOVES = [
  { move: 'top', icon: 'i-tabler-arrow-bar-up', label: 'moveTop' },
  { move: 'up', icon: 'i-tabler-arrow-up', label: 'moveUp' },
  { move: 'down', icon: 'i-tabler-arrow-down', label: 'moveDown' },
  { move: 'bottom', icon: 'i-tabler-arrow-bar-down', label: 'moveBottom' }
] as const

async function moveWithinSection(move: (typeof MOVES)[number]['move']) {
  const target = projectStore.sectionMoveTarget(currentCard.value.key, move)
  if (!target || updating.value) return

  updating.value = true

  try {
    await projectStore.moveCard(currentCard.value.key, target)
  } catch {
    toast.add({
      title: t('cards.detail.moveError.title'),
      description: t('cards.detail.moveError.description'),
      color: 'error'
    })
  } finally {
    updating.value = false
  }
}

const moveItems = computed(() => [MOVES.map(({ move, icon, label }) => ({
  label: t(`cards.detail.${label}`),
  icon,
  disabled: updating.value || !projectStore.sectionMoveTarget(currentCard.value.key, move),
  onSelect: () => moveWithinSection(move)
}))])

const backlogSectionItems = computed(() => [projectStore.sections.map(({ key: backlogSection, name }) => ({
  label: name,
  type: 'checkbox' as const,
  checked: backlogSection === currentCard.value.backlogSection,
  disabled: backlogSection === currentCard.value.backlogSection || updating.value,
  onSelect: () => updateBacklogSection(backlogSection)
}))])
</script>

<template>
  <article
    :class="panel
      ? 'flex flex-col gap-[18px]'
      : 'mx-auto grid w-full max-w-[1200px] grid-cols-1 gap-x-10 gap-y-4 px-4 pt-6 pb-16 md:grid-cols-[minmax(0,1fr)_280px] md:grid-rows-[auto_1fr] md:gap-y-7 md:px-6 md:pt-8'"
    data-card-detail
  >
    <header :class="panel ? '' : 'flex min-w-0 flex-col gap-2.5'">
      <div
        v-if="!panel"
        class="flex flex-wrap items-center gap-2.5 max-md:gap-1.5"
      >
        <template v-if="currentCard.parentCardKey">
          <NuxtLink
            :to="cardLink(currentCard.parentCardKey)"
            class="rounded text-[13px] text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-primary"
          >
            {{ currentCard.parentCardKey }}
          </NuxtLink>
          <span class="-mx-1 text-dimmed">/</span>
        </template>
        <CardKey
          :card-key="currentCard.key"
          class="text-[13px]"
        />
        <!-- "Issue" is the default type: on a phone its name makes room for the actions. -->
        <span
          class="flex items-center gap-1 text-xs text-dimmed"
          :class="currentCard.type === 'issue' && 'max-md:sr-only'"
          data-card-type
        >
          <CardTypeIcon
            v-if="currentCard.type !== 'issue'"
            :type="currentCard.type"
            class="size-3.5"
          />
          <span>{{ $t(`cards.detail.type.${currentCard.type}`) }}</span>
        </span>
        <span class="flex-1" />
        <ProjectsViewerTag v-if="viewer" />
        <CardWatch :card="currentCard" />
        <CardArchive
          v-if="currentCard.type !== 'task' && !archived"
          :card-key="currentCard.key"
          :title="currentCard.title"
          :open-issues="openIssues(currentCard)"
        />
        <CardDelete
          v-if="currentCard.type !== 'task' && !projectReadOnly"
          :card-key="currentCard.key"
          :title="currentCard.title"
          :type="currentCard.type"
          :count="currentCard.type === 'epic' ? currentCard.issues.length : currentCard.tasks.length"
          :archivable="offersArchive(currentCard)"
          @deleted="navigateTo(`/projects/${currentCard.project.id}/backlog`)"
        />
        <button
          v-if="currentCard.status === 'done' && !archived"
          type="button"
          class="inline-flex h-11 cursor-pointer items-center gap-1.5 rounded-lg border border-default bg-elevated px-3 text-[13px] font-medium whitespace-nowrap text-highlighted focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-60 max-md:size-11 max-md:justify-center max-md:px-0 md:h-[34px]"
          :aria-label="$t('cards.detail.reopen')"
          :disabled="updating"
          data-card-reopen
          @click="updateStatus('todo')"
        >
          <UIcon
            name="i-tabler-rotate-2"
            class="size-3.5"
            aria-hidden="true"
          />
          <span class="max-md:hidden">{{ $t('cards.detail.reopen') }}</span>
        </button>
      </div>
      <div
        v-if="currentCard.archivedAt"
        role="status"
        class="flex flex-wrap items-center gap-3 rounded-xl border border-default bg-elevated px-3.5 py-3 text-[13px]"
        :class="panel && 'mb-[18px]'"
        data-card-archived
      >
        <UIcon
          name="i-tabler-archive"
          class="size-4 text-dimmed"
          aria-hidden="true"
        />
        <span class="min-w-0 flex-[1_1_200px]">
          <b class="font-semibold text-highlighted">{{ currentCard.archivedBy
            ? $t('cards.detail.archive.archivedBy', { date: formatDate(currentCard.archivedAt, locale, timeZone), name: currentCard.archivedBy.name })
            : $t('cards.detail.archive.archived', { date: formatDate(currentCard.archivedAt, locale, timeZone) }) }}</b>
          <br>
          <span class="text-muted">{{ $t(currentCard.type === 'epic' ? 'cards.detail.archive.readOnlyEpic' : 'cards.detail.archive.readOnly') }}</span>
        </span>
        <UButton
          v-if="!projectReadOnly"
          icon="i-tabler-restore"
          size="sm"
          :loading="archive.pending.value"
          :aria-label="$t('cards.detail.archive.restoreLabel', { key: currentCard.key })"
          data-card-restore
          @click="archive.setArchived(currentCard.key, currentCard.title, false)"
        >
          {{ $t('cards.detail.archive.restore') }}
        </UButton>
      </div>
      <div class="flex items-start gap-2">
        <div
          v-if="editingTitle"
          class="flex min-w-0 flex-1 flex-wrap items-start gap-1"
        >
          <UInput
            v-model="titleDraft"
            autofocus
            class="min-w-0 flex-1"
            size="lg"
            @keydown.enter.prevent="saveTitle"
            @keydown.esc.prevent="cancelTitleEditing"
          />
          <UButton
            :aria-label="$t('cards.detail.confirmTitle')"
            icon="i-tabler-check"
            color="neutral"
            variant="outline"
            size="sm"
            class="size-9 justify-center"
            @click="saveTitle"
          />
          <UButton
            :aria-label="$t('cards.detail.cancelTitleEditing')"
            icon="i-tabler-x"
            color="neutral"
            variant="outline"
            size="sm"
            class="size-9 justify-center"
            @click="cancelTitleEditing"
          />
        </div>
        <template v-else>
          <h1
            ref="titleHeading"
            class="min-w-0 flex-1 font-semibold text-balance"
            :class="[panel ? 'text-xl/7' : 'text-[22px]/7 tracking-[-0.01em] md:text-[28px]/9 md:tracking-[-0.02em]', !archived && 'cursor-text']"
            :tabindex="archived ? undefined : 0"
            @click="startTitleEditing"
            @keydown.enter.prevent="startTitleEditing"
            @keydown.space.prevent="startTitleEditing"
          >
            {{ currentCard.title }}
          </h1>
        </template>
      </div>
      <div
        v-if="waitingOn.length"
        class="flex flex-wrap items-center gap-2 text-[13px] text-muted"
      >
        <CardBlocked :card="currentCard" />
        {{ $t('cards.relationships.waitingOn') }}
        <CardDescription
          v-for="blocker in waitingOn"
          :key="blocker.key"
          :markdown="`[${blocker.key}](/cards/${blocker.key})`"
        />
      </div>
      <p
        v-if="!panel && currentCard.status === 'done'"
        role="status"
        class="mt-1 flex items-center gap-2.5 text-[13px] text-muted"
        data-card-completed
      >
        <span
          class="relative size-[22px] flex-none"
          aria-hidden="true"
        >
          <span class="absolute inset-[3px] rounded-full bg-done" />
          <span class="absolute top-0 -left-[3px] h-0.5 w-[5px] -rotate-[30deg] bg-spark" />
          <span class="absolute top-px -right-[3px] size-[3px] rounded-full bg-dot" />
          <span class="absolute -right-0.5 bottom-0 h-0.5 w-[5px] rotate-[35deg] bg-ribbon" />
        </span>
        <span>
          <b class="font-semibold text-highlighted">{{ $t('cards.detail.completed.title') }}</b>
          <time
            v-if="currentCard.completedAt"
            :datetime="currentCard.completedAt"
            data-card-completed-at
          >{{ ' ' + formatDate(currentCard.completedAt, locale, timeZone) }}</time>
          · {{ allTasksDone ? $t('cards.detail.completed.allTasks', { count: currentCard.tasks.length }) : $t('cards.detail.completed.nice') }}
        </span>
      </p>
    </header>

    <!-- One right column on the wide page; otherwise the fields stay on top and the watchers go last. -->
    <div
      class="contents"
      :class="!panel && 'md:flex md:flex-col md:gap-4 md:col-start-2 md:row-span-2 md:row-start-1 md:self-start'"
    >
      <fieldset
        class="contents"
        :disabled="archived"
      >
        <div
          class="flex flex-col gap-y-2.5 text-[13px]"
          :class="panel ? '[&_dd]:mb-3.5 [&_dt]:text-xs/[18px]' : 'md:gap-y-0 md:rounded-xl md:border md:border-default md:bg-elevated md:p-4 md:pb-0.5 md:[&_dd]:mb-3.5 md:[&_dt]:text-xs/[18px]'"
          data-card-fields
        >
          <dl :class="listClass">
            <dt class="text-dimmed">
              {{ $t('cards.detail.statusLabel') }}
            </dt>
            <dd>
              <UDropdownMenu :items="statusItems">
                <button
                  type="button"
                  :aria-label="$t('cards.detail.changeStatus', { key: currentCard.key, status: currentCard.statusName })"
                  class="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-default bg-elevated pe-1.5 focus-visible:outline-2 focus-visible:outline-primary"
                  :class="panel ? 'h-7 ps-1' : 'h-11 ps-1.5 md:h-[30px]'"
                  data-status-button
                >
                  <span
                    class="inline-flex h-[22px] items-center gap-1.5 rounded-full px-2 text-xs font-medium whitespace-nowrap"
                    :class="STATUS_PILL[currentCard.status]"
                    :data-status-pill="currentCard.status"
                  >
                    <CardStatusIcon
                      :status="currentCard.status"
                      class="!size-3"
                    />
                    {{ currentCard.statusName }}
                  </span>
                  <UIcon
                    name="i-tabler-chevron-down"
                    class="size-3 text-dimmed"
                    aria-hidden="true"
                  />
                </button>
              </UDropdownMenu>
            </dd>
            <CardAssigneePicker
              :key="currentCard.id"
              :card="currentCard"
              :read-only="archived"
            />
          </dl>
          <button
            type="button"
            class="flex h-11 w-full cursor-pointer items-center gap-2 rounded-xl border border-default bg-elevated px-3 text-start font-medium text-highlighted focus-visible:outline-2 focus-visible:outline-primary md:hidden"
            :aria-expanded="detailsOpen"
            data-card-details-toggle
            @click="detailsOpen = !detailsOpen"
          >
            <UIcon
              :name="detailsOpen ? 'i-tabler-chevron-down' : 'i-tabler-chevron-right'"
              class="size-3.5 flex-none"
              aria-hidden="true"
            />
            {{ $t('cards.detail.details') }}
            <span class="ms-auto truncate text-xs font-normal text-dimmed">{{ detailsSummary }}</span>
          </button>
          <div
            class="flex flex-col gap-y-2.5"
            :class="[!panel && 'md:gap-y-0', !detailsOpen && 'max-md:hidden']"
            data-card-more-fields
          >
            <dl :class="listClass">
              <template v-if="currentCard.type === 'issue'">
                <dt class="text-dimmed">
                  {{ $t('cards.kind.label') }}
                </dt>
                <dd>
                  <CardKindPicker
                    :model-value="currentCard.issueKind ?? null"
                    :disabled="archived || updating"
                    @update:model-value="updateCard({ issueKind: $event })"
                  />
                </dd>
              </template>
              <template v-if="currentCard.type !== 'epic'">
                <dt class="text-dimmed">
                  {{ $t('cards.priority.label') }}
                </dt>
                <dd>
                  <CardPriorityPicker
                    :model-value="currentCard.priority ?? null"
                    :disabled="archived || updating"
                    @update:model-value="updateCard({ priority: $event })"
                  />
                </dd>
              </template>
              <dt class="text-dimmed">
                {{ $t('cards.due.label') }}
              </dt>
              <dd>
                <CardDuePicker
                  :model-value="currentCard.dueDate ?? null"
                  :disabled="archived || updating"
                  :done="currentCard.status === 'done'"
                  detail
                  @update:model-value="updateCard({ dueDate: $event })"
                />
              </dd>
              <template v-if="currentCard.type === 'issue'">
                <dt class="text-dimmed">
                  {{ $t('cards.estimate.label') }}
                </dt>
                <dd>
                  <CardEstimatePicker
                    :model-value="currentCard.estimate ?? null"
                    :disabled="archived || updating"
                    detail
                    @update:model-value="updateCard({ estimate: $event })"
                  />
                </dd>
              </template>
            </dl>
            <CardCustomFields
              v-if="currentCard.type === 'issue'"
              :card="currentCard"
              :read-only="archived"
              :hide-manage="!canManage"
              :list-class="listClass"
            />
            <dl :class="listClass">
              <template v-if="currentCard.type !== 'epic'">
                <dt class="text-dimmed">
                  <template v-if="panel">
                    {{ $t('cards.detail.sectionLabel') }}
                  </template>
                  <template v-else>
                    <span class="md:hidden">{{ $t('cards.detail.sectionLabel') }}</span>
                    <span class="max-md:hidden">{{ $t('cards.detail.backlogSectionLabel') }}</span>
                  </template>
                </dt>
                <dd class="flex items-center gap-1.5">
                  <UDropdownMenu
                    v-if="currentCard.status !== 'done'"
                    :items="backlogSectionItems"
                  >
                    <button
                      type="button"
                      :aria-label="$t('cards.detail.changeBacklogSection', { key: currentCard.key, section: projectStore.sectionName(currentCard.backlogSection) })"
                      class="inline-flex cursor-pointer items-center gap-1 rounded focus-visible:outline-2 focus-visible:outline-primary"
                    >
                      {{ projectStore.sectionName(currentCard.backlogSection) }}
                      <UIcon
                        name="i-tabler-chevron-down"
                        class="size-3 text-dimmed"
                        aria-hidden="true"
                      />
                    </button>
                  </UDropdownMenu>
                  <span v-else>{{ projectStore.sectionName(currentCard.backlogSection) }}</span>
                  <UDropdownMenu
                    v-if="currentCard.type === 'issue' && currentCard.status !== 'done'"
                    :items="moveItems"
                  >
                    <UButton
                      :aria-label="$t('cards.detail.move', { key: currentCard.key })"
                      icon="i-tabler-arrows-sort"
                      color="neutral"
                      variant="ghost"
                      size="xs"
                      class="tap-target size-6 p-1 text-dimmed"
                      data-card-move
                    />
                  </UDropdownMenu>
                </dd>
              </template>
              <CardEpicPicker
                v-if="currentCard.type === 'issue'"
                :key="currentCard.id"
                :card="currentCard"
              />
              <CardLabelPicker
                :key="currentCard.id"
                :card="currentCard"
              />
              <template v-if="!panel">
                <dt class="text-dimmed max-md:hidden">
                  {{ $t('cards.detail.createdLabel') }}
                </dt>
                <dd class="max-md:hidden">
                  <time :datetime="currentCard.createdAt">{{ formatDate(currentCard.createdAt, locale, timeZone) }}</time>
                  <template v-if="currentCard.createdBy">
                    {{ ' ' + $t('cards.detail.createdBy', { name: currentCard.createdBy.name }) }}
                  </template>
                </dd>
                <dt class="text-dimmed max-md:hidden">
                  {{ $t('cards.detail.updatedLabel') }}
                </dt>
                <dd class="max-md:hidden">
                  <time :datetime="currentCard.updatedAt">{{ formatDate(currentCard.updatedAt, locale, timeZone) }}</time>
                </dd>
              </template>
            </dl>
          </div>
          <p
            v-if="viewer"
            class="text-xs text-dimmed md:mb-3.5"
            data-viewer-details
          >
            {{ $t('projects.roles.viewerDetails') }}
          </p>
        </div>
      </fieldset>
      <CardWatchers
        :card="currentCard"
        :panel="panel"
        :class="panel ? 'order-last' : 'max-md:order-last'"
      />
    </div>

    <div
      class="flex min-w-0 flex-col"
      :class="panel ? 'gap-[18px]' : 'gap-7'"
    >
      <fieldset
        class="contents"
        :disabled="archived"
      >
        <section
          class="min-w-0"
          aria-labelledby="card-description-heading"
          @click="!editingDescription && startDescriptionEditing()"
        >
          <div
            class="flex items-center justify-between"
            :class="panel ? 'mb-2' : 'mb-2.5'"
          >
            <h2
              id="card-description-heading"
              class="text-xs/[18px] font-semibold tracking-[0.06em] text-dimmed uppercase"
            >
              {{ $t('cards.create.cardDescription') }}
            </h2>
            <button
              v-if="!editingDescription"
              ref="descriptionButton"
              :class="{ 'sr-only focus:not-sr-only': panel }"
              type="button"
              class="inline-flex h-7 cursor-pointer items-center rounded-lg border border-default bg-elevated px-3 text-xs font-medium text-highlighted focus-visible:outline-2 focus-visible:outline-primary"
              data-description-edit
            >
              {{ $t('cards.detail.editDescription') }}
            </button>
          </div>
          <template v-if="editingDescription">
            <div @click.stop>
              <CardDescriptionEditor
                v-model="descriptionDraft"
                :placeholder="$t('cards.create.descriptionPlaceholder')"
                :project-id="currentCard.project.id"
                :card-key="currentCard.key"
              />
              <div class="mt-2 flex justify-end gap-2">
                <UButton
                  color="neutral"
                  variant="ghost"
                  @click="cancelDescriptionEditing"
                >
                  {{ $t('cards.detail.cancelDescriptionEditing') }}
                </UButton>
                <UButton
                  icon="i-tabler-check"
                  @click="saveDescription"
                >
                  {{ $t('cards.detail.confirmDescription') }}
                </UButton>
              </div>
            </div>
          </template>
          <template v-else>
            <CardDescription
              v-if="currentCard.description"
              :markdown="currentCard.description"
              :project-id="currentCard.project.id"
            />
            <button
              v-else
              type="button"
              class="w-full cursor-text rounded-lg border border-dashed border-default p-3 text-start text-[13px] text-dimmed focus-visible:outline-2 focus-visible:outline-primary"
              data-description-empty
            >
              {{ $t('cards.detail.descriptionPlaceholder') }}
            </button>
          </template>
        </section>

        <CardAttachments
          :key="`attachments ${currentCard.key}`"
          :card-key="currentCard.key"
          :read-only="archived"
        />

        <CardReminders
          :key="`reminders ${currentCard.key}`"
          :card="currentCard"
          :read-only="archived"
          :panel="panel"
        />
        <CardRelationships
          v-if="currentCard.type !== 'epic'"
          :key="currentCard.key"
          :card="currentCard"
          :read-only="archived"
        />
        <CardPullRequests
          :key="`pull-requests ${currentCard.key}`"
          :card-key="currentCard.key"
          :read-only="archived"
        />
        <CardTasks
          v-if="currentCard.type === 'issue'"
          :project-id="currentCard.project.id"
          :parent-card-key="currentCard.key"
          :tasks="currentCard.tasks"
          :read-only="archived"
        />
        <CardEpicIssues
          v-else-if="currentCard.type === 'epic'"
          :project-id="currentCard.project.id"
          :epic-key="currentCard.key"
          :issues="currentCard.issues"
          :read-only="archived"
        />
      </fieldset>
      <CardTimeline
        :card-key="currentCard.key"
        :project-id="currentCard.project.id"
        :subject="currentCard.type"
        :panel="panel"
        :read-only="archived"
      />
    </div>
  </article>
</template>
