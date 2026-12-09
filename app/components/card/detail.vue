<script setup lang="ts">
import type { BadgeProps } from '@nuxt/ui'

import { CARD_BACKLOG_SECTIONS, CARD_STATUSES, type CardBacklogSection, type CardStatus } from '#shared/constants/card'
import type { CardDetailResponse } from '#shared/contracts/card'
import { useProjectStore } from '~/stores/project'

const props = defineProps<{ card: CardDetailResponse }>()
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

const backlogSectionItems = computed(() => [CARD_BACKLOG_SECTIONS.map(backlogSection => ({
  label: t(`cards.detail.backlogSection.${backlogSection}`),
  type: 'checkbox' as const,
  checked: backlogSection === currentCard.value.backlogSection,
  disabled: backlogSection === currentCard.value.backlogSection || updating.value,
  onSelect: () => updateBacklogSection(backlogSection)
}))])

function statusColor(status: CardStatus): NonNullable<BadgeProps['color']> {
  if (status === 'done') return 'success'
  if (status === 'in_progress') return 'info'
  return 'neutral'
}
</script>

<template>
  <article
    class="mx-auto max-w-6xl"
    data-card-detail
  >
    <header class="space-y-2">
      <div class="flex items-center gap-2 text-sm font-medium">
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
      <div class="mt-1">
        <UDropdownMenu :items="statusItems">
          <UBadge
            as="button"
            type="button"
            :aria-label="$t('cards.detail.changeStatus', { key: currentCard.key })"
            :color="statusColor(currentCard.status)"
            variant="soft"
            size="md"
            class="cursor-pointer gap-1 px-3 py-1 text-sm"
          >
            {{ $t(`cards.detail.status.${currentCard.status}`) }}
            <UIcon
              name="i-tabler-chevron-down"
              class="size-4"
              aria-hidden="true"
            />
          </UBadge>
        </UDropdownMenu>
      </div>
    </header>

    <div class="mt-4 space-y-8 pt-4">
      <section
        class="min-w-0"
        aria-labelledby="card-description-heading"
        @click="!editingDescription && startDescriptionEditing()"
      >
        <h2
          id="card-description-heading"
          class="mb-4 text-sm font-semibold text-muted"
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
      />
      <CardEpicIssues
        v-else-if="currentCard.type === 'epic'"
        :issues="currentCard.issues"
      />

      <aside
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
