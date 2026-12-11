<script setup lang="ts">
import { CARD_BACKLOG_SECTIONS, CARD_STATUSES, type CardBacklogSection, type CardStatus } from '#shared/constants/card'
import type { CardDetailResponse } from '#shared/contracts/card'
import { useProjectStore } from '~/stores/project'

const props = defineProps<{ card: CardDetailResponse, panel?: boolean }>()
const { t } = useI18n()
const toast = useToast()
const projectStore = useProjectStore()
const route = useRoute()
const epicLink = useContextualCardLink()
const currentCard = computed(() => projectStore.cardDetailByKey(props.card.key) ?? props.card)
const cardIcons = {
  epic: 'i-tabler-bolt',
  issue: 'i-tabler-file-description-filled',
  task: 'i-tabler-checkbox'
} as const
const editingTitle = ref(false)
const titleDraft = ref('')
const editingDescription = ref(false)
const descriptionDraft = ref('')
const updating = ref(false)

function cardLink(key: string) {
  if (!route.path.startsWith('/projects/')) return `/cards/${key}`
  return {
    path: route.path.endsWith('/board') ? route.path : `/projects/${currentCard.value.project.id}`,
    query: { ...route.query, card: key }
  }
}

function startTitleEditing() {
  titleDraft.value = currentCard.value.title
  editingTitle.value = true
}

function cancelTitleEditing() {
  editingTitle.value = false
  titleDraft.value = ''
}

function startDescriptionEditing() {
  descriptionDraft.value = currentCard.value.description ?? ''
  editingDescription.value = true
}

function cancelDescriptionEditing() {
  editingDescription.value = false
  descriptionDraft.value = ''
}

async function updateCard(input: { title?: string, description?: string | null, status?: CardStatus }) {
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

  if (description === currentCard.value.description) {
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

  if (title === currentCard.value.title) {
    cancelTitleEditing()
    return
  }

  if (await updateCard({ title })) {
    cancelTitleEditing()
  }
}

async function updateStatus(status: CardStatus) {
  if (status === currentCard.value.status) return
  await updateCard({ status })
}

async function updateBacklogSection(backlogSection: CardBacklogSection) {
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

const statusItems = computed(() => [CARD_STATUSES.map(status => ({
  label: t(`cards.detail.status.${status}`),
  type: 'checkbox' as const,
  checked: status === currentCard.value.status,
  color: statusColor(status),
  disabled: updating.value,
  onSelect: () => updateStatus(status)
}))])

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

const backlogSectionItems = computed(() => [CARD_BACKLOG_SECTIONS.map(backlogSection => ({
  label: t(`cards.detail.backlogSection.${backlogSection}`),
  type: 'checkbox' as const,
  checked: backlogSection === currentCard.value.backlogSection,
  disabled: backlogSection === currentCard.value.backlogSection || updating.value,
  onSelect: () => updateBacklogSection(backlogSection)
}))])
</script>

<template>
  <article
    :class="panel ? 'flex flex-col gap-[18px]' : 'mx-auto max-w-6xl'"
    data-card-detail
  >
    <header :class="panel ? '' : 'space-y-2'">
      <div
        v-if="!panel"
        class="flex items-center gap-2 text-sm font-medium"
      >
        <template v-if="currentCard.epic">
          <NuxtLink
            :to="epicLink(currentCard.epic.key)"
            class="inline-flex items-center gap-1 rounded text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-primary"
          >
            <UIcon
              :name="cardIcons.epic"
              class="size-4 text-muted"
              aria-hidden="true"
            />
            {{ currentCard.epic.key }}
          </NuxtLink>
          <span class="text-muted">/</span>
        </template>
        <template v-if="currentCard.parentCardKey">
          <NuxtLink
            :to="cardLink(currentCard.parentCardKey)"
            class="inline-flex items-center gap-1 rounded text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-primary"
          >
            <UIcon
              :name="cardIcons.issue"
              class="size-4 text-muted"
              aria-hidden="true"
            />
            {{ currentCard.parentCardKey }}
          </NuxtLink>
          <span class="text-muted">/</span>
        </template>
        <NuxtLink
          :to="`/cards/${currentCard.key}`"
          class="inline-flex items-center gap-1 rounded text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-primary"
        >
          <UIcon
            :name="cardIcons[currentCard.type]"
            class="size-4 text-muted"
            aria-hidden="true"
          />
          {{ currentCard.key }}
        </NuxtLink>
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
            class="min-w-0 flex-1 cursor-text text-2xl font-semibold text-balance lg:text-3xl"
            tabindex="0"
            @click="startTitleEditing"
            @keydown.enter.prevent="startTitleEditing"
            @keydown.space.prevent="startTitleEditing"
          >
            {{ currentCard.title }}
          </h1>
        </template>
      </div>
      <div
        v-if="!panel"
        class="mt-1"
      >
        <UDropdownMenu :items="statusItems">
          <button
            type="button"
            :aria-label="$t('cards.detail.changeStatus', { key: currentCard.key })"
            class="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full px-2.5 text-xs font-medium whitespace-nowrap focus-visible:outline-2 focus-visible:outline-primary"
            :class="STATUS_PILL[currentCard.status]"
            :data-status-pill="currentCard.status"
          >
            <CardStatusIcon :status="currentCard.status" />
            {{ $t(`cards.detail.status.${currentCard.status}`) }}
            <UIcon
              name="i-tabler-chevron-down"
              class="size-3"
              aria-hidden="true"
            />
          </button>
        </UDropdownMenu>
      </div>
    </header>

    <dl
      v-if="panel"
      class="grid grid-cols-[88px_minmax(0,1fr)] items-center gap-y-2.5 text-[13px]"
      data-card-fields
    >
      <dt class="text-dimmed">
        {{ $t('cards.detail.statusLabel') }}
      </dt>
      <dd>
        <UDropdownMenu :items="statusItems">
          <button
            type="button"
            :aria-label="$t('cards.detail.changeStatus', { key: currentCard.key })"
            class="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg border border-default bg-white pe-1.5 ps-1 focus-visible:outline-2 focus-visible:outline-primary dark:bg-elevated"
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
              {{ $t(`cards.detail.status.${currentCard.status}`) }}
            </span>
            <UIcon
              name="i-tabler-chevron-down"
              class="size-3 text-dimmed"
              aria-hidden="true"
            />
          </button>
        </UDropdownMenu>
      </dd>
      <template v-if="currentCard.type !== 'epic'">
        <dt class="text-dimmed">
          {{ $t('cards.detail.sectionLabel') }}
        </dt>
        <dd class="flex items-center gap-1.5">
          <UDropdownMenu
            v-if="currentCard.status !== 'done'"
            :items="backlogSectionItems"
          >
            <button
              type="button"
              :aria-label="$t('cards.detail.changeBacklogSection', { key: currentCard.key })"
              class="inline-flex cursor-pointer items-center gap-1 rounded focus-visible:outline-2 focus-visible:outline-primary"
            >
              {{ $t(`cards.detail.backlogSection.${currentCard.backlogSection}`) }}
              <UIcon
                name="i-tabler-chevron-down"
                class="size-3 text-dimmed"
                aria-hidden="true"
              />
            </button>
          </UDropdownMenu>
          <span v-else>{{ $t(`cards.detail.backlogSection.${currentCard.backlogSection}`) }}</span>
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
              class="size-6 p-1 text-dimmed"
              data-card-move
            />
          </UDropdownMenu>
        </dd>
      </template>
      <CardEpicPicker
        v-if="currentCard.type === 'issue'"
        :key="currentCard.id"
        :card="currentCard"
        panel
      />
    </dl>

    <div :class="panel ? 'flex flex-col gap-[18px]' : 'mt-4 space-y-8 pt-4'">
      <section
        class="min-w-0"
        aria-labelledby="card-description-heading"
        @click="!editingDescription && startDescriptionEditing()"
      >
        <h2
          id="card-description-heading"
          class="text-sm font-semibold text-muted"
          :class="panel ? 'mb-2' : 'mb-4'"
        >
          {{ $t('cards.create.cardDescription') }}
        </h2>
        <template v-if="editingDescription">
          <div @click.stop>
            <CardDescriptionEditor
              v-model="descriptionDraft"
              :placeholder="$t('cards.create.descriptionPlaceholder')"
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
          />
          <button
            v-else-if="panel"
            type="button"
            class="w-full cursor-text rounded-lg border border-dashed border-default p-3 text-start text-[13px] text-dimmed focus-visible:outline-2 focus-visible:outline-primary"
            data-description-empty
          >
            {{ $t('cards.detail.descriptionPlaceholder') }}
          </button>
          <p
            v-else
            class="cursor-text text-muted"
          >
            {{ $t('cards.detail.emptyDescription') }}
          </p>
        </template>
      </section>

      <CardTasks
        v-if="currentCard.type === 'issue'"
        :project-id="currentCard.project.id"
        :parent-card-key="currentCard.key"
        :tasks="currentCard.tasks"
        :panel="panel"
      />
      <CardEpicIssues
        v-else-if="currentCard.type === 'epic'"
        :issues="currentCard.issues"
      />

      <aside
        v-if="!panel"
        class="border-t border-default pt-6"
        aria-labelledby="card-details-heading"
      >
        <h2
          id="card-details-heading"
          class="text-sm font-semibold text-muted"
        >
          {{ $t('cards.detail.details') }}
        </h2>

        <dl class="mt-5 space-y-5">
          <div v-if="currentCard.type !== 'epic'">
            <dt class="text-xs text-muted">
              {{ $t('cards.detail.backlogSectionLabel') }}
            </dt>
            <dd class="mt-1">
              <UDropdownMenu
                v-if="currentCard.status !== 'done'"
                :items="backlogSectionItems"
              >
                <UBadge
                  as="button"
                  type="button"
                  :aria-label="$t('cards.detail.changeBacklogSection', { key: currentCard.key })"
                  color="neutral"
                  variant="outline"
                  class="cursor-pointer"
                >
                  {{ $t(`cards.detail.backlogSection.${currentCard.backlogSection}`) }}
                  <UIcon
                    name="i-tabler-chevron-down"
                    class="ms-1 size-3"
                    aria-hidden="true"
                  />
                </UBadge>
              </UDropdownMenu>
              <UBadge
                v-else
                color="neutral"
                variant="outline"
              >
                {{ $t(`cards.detail.backlogSection.${currentCard.backlogSection}`) }}
              </UBadge>
            </dd>
          </div>

          <CardEpicPicker
            v-if="currentCard.type === 'issue'"
            :key="currentCard.id"
            :card="currentCard"
          />

          <div>
            <dt class="text-xs text-muted">
              {{ $t('cards.detail.projectLabel') }}
            </dt>
            <dd>
              <UButton
                :to="`/projects/${currentCard.project.id}${currentCard.type === 'epic' ? '/epics' : ''}`"
                color="neutral"
                variant="link"
                class="px-0"
              >
                {{ currentCard.project.name }}
              </UButton>
            </dd>
          </div>
        </dl>
      </aside>
    </div>
  </article>
</template>
