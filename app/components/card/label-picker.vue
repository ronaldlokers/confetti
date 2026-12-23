<script setup lang="ts">
import type { CardDetailResponse } from '#shared/contracts/card'
import { DEFAULT_LABEL_COLOR, LABEL_COLORS, LABEL_NAME_MAX_LENGTH } from '#shared/constants/project'
import type { LabelListResponse, LabelResponse } from '#shared/contracts/label'
import { useProjectStore } from '~/stores/project'

type CardLabel = CardDetailResponse['labels'][number]

const props = defineProps<{ card: CardDetailResponse }>()
const { t } = useI18n()
const store = useProjectStore()
const labelsUrl = () => `/api/v1/projects/${props.card.project.id}/labels`
// Archived labels are loaded only to tell their names apart; they are never offered for a new assignment.
const { data, status, error, refresh } = useLazyFetch<LabelListResponse>(labelsUrl, { query: { archived: 'true' } })
const options = computed(() => data.value?.items.filter(label => !label.archived).map(({ id, name, color, archived }) => ({ id, name, color, archived })) ?? [])
const selected = computed(() => props.card.labels.filter(label => !label.archived).map(label => label.id))
const failed = ref(false)
const taken = ref('')
const announcement = ref('')

// Names are unique ignoring case, archived ones included, so an exact match is never created again.
const search = ref('')
const term = computed(() => search.value.trim())
const exact = computed(() => data.value?.items.find(label => label.name.toLowerCase() === term.value.toLowerCase()))
const tooLong = computed(() => term.value.length > LABEL_NAME_MAX_LENGTH)
const nextColor = computed(() => LABEL_COLORS.find(color => !options.value.some(label => label.color === color)) ?? DEFAULT_LABEL_COLOR)
const createItem = computed(() => term.value && !exact.value && !tooLong.value ? { position: 'bottom' as const, when: 'always' as const } : false)

async function create() {
  const name = term.value
  failed.value = false
  taken.value = ''
  let created: LabelResponse
  try {
    created = await $fetch<LabelResponse>(labelsUrl(), { method: 'POST', body: { name, color: nextColor.value } })
  } catch (error) {
    // Someone took the name meanwhile: reload, so the picker offers that label instead.
    if ((error as { statusCode?: number }).statusCode === 409) taken.value = name
    else failed.value = true
    await refresh()
    return
  }
  await refresh()
  const { id, color, archived } = created
  try {
    await store.setCardLabel(props.card.key, { id, name: created.name, color, archived }, true)
    announcement.value = t('cards.labels.created', { name: created.name })
  } catch {
    failed.value = true
  }
}

async function toggle(label: CardLabel, assigned: boolean) {
  failed.value = false
  taken.value = ''
  try {
    await store.setCardLabel(props.card.key, label, assigned)
    announcement.value = t(assigned ? 'cards.labels.added' : 'cards.labels.removed', { name: label.name })
  } catch {
    failed.value = true
  }
}

// The menu hands back the whole selection; the difference with the card says which one label changed.
function onSelect(ids: string[]) {
  const added = options.value.find(label => ids.includes(label.id) && !selected.value.includes(label.id))
  if (added) return toggle(added, true)
  const removed = props.card.labels.find(label => selected.value.includes(label.id) && !ids.includes(label.id))
  if (removed) return toggle(removed, false)
}
</script>

<template>
  <div class="contents">
    <dt class="text-dimmed">
      {{ $t('cards.labels.title') }}
    </dt>
    <dd
      class="flex flex-wrap items-center gap-1.5"
      data-card-labels
    >
      <span
        v-for="label in card.labels"
        :key="label.id"
        class="inline-flex h-6 max-w-full items-center gap-1.5 rounded-full border ps-2 pe-0.5 text-xs text-highlighted"
        :class="label.archived ? 'border-dashed border-accented text-muted' : 'border-default bg-elevated'"
        :data-card-label="label.name"
        :data-archived="label.archived || undefined"
      >
        <span
          class="size-2 shrink-0 rounded-full"
          :class="label.archived && 'opacity-50'"
          :style="{ backgroundColor: `var(--swatch-${label.color})` }"
          aria-hidden="true"
        />
        <span class="truncate">{{ label.name }}</span>
        <span
          v-if="label.archived"
          class="text-dimmed"
        >{{ $t('cards.labels.archived') }}</span>
        <button
          type="button"
          :aria-label="$t('cards.labels.remove', { name: label.name })"
          class="grid size-5 cursor-pointer place-items-center rounded-full text-dimmed hover:bg-wash hover:text-highlighted focus-visible:outline-2 focus-visible:outline-primary"
          @click="toggle(label, false)"
        >
          <UIcon
            name="i-tabler-x"
            class="size-3"
            aria-hidden="true"
          />
        </button>
      </span>
      <USelectMenu
        v-model:search-term="search"
        :model-value="selected"
        :items="options"
        value-key="id"
        label-key="name"
        multiple
        :search-input="{ placeholder: $t('cards.labels.search') }"
        :create-item="createItem"
        :disabled="status === 'pending' || Boolean(error)"
        :trailing-icon="false"
        :content="{ align: 'start' }"
        :ui="{ content: 'min-w-52' }"
        variant="ghost"
        size="xs"
        :aria-label="$t('cards.labels.change', { key: card.key })"
        class="h-6 cursor-pointer px-1.5 text-xs text-dimmed hover:bg-wash hover:text-highlighted focus:bg-wash focus:text-highlighted"
        :class="!card.labels.length && '-ms-1.5'"
        data-card-label-trigger
        @update:model-value="onSelect"
        @create="create"
      >
        <span class="inline-flex items-center gap-1">
          <UIcon
            name="i-tabler-plus"
            class="size-3"
            aria-hidden="true"
          />
          {{ $t('cards.labels.add') }}
        </span>
        <template #item-leading="{ item }">
          <span
            class="ms-0.5 size-2 shrink-0 self-center rounded-full"
            :style="{ backgroundColor: `var(--swatch-${item.color})` }"
            aria-hidden="true"
          />
        </template>
        <template #create-item-label>
          <span class="flex items-center gap-1.5">
            <UIcon
              name="i-tabler-plus"
              class="size-3.5 shrink-0 text-primary"
              aria-hidden="true"
            />
            <span class="truncate">{{ $t('cards.labels.create', { name: term }) }}</span>
            <span
              class="size-2 shrink-0 rounded-full"
              :style="{ backgroundColor: `var(--swatch-${nextColor})` }"
              aria-hidden="true"
            />
            <span class="sr-only">{{ $t('cards.labels.createColor', { color: $t(`projects.labels.colors.${nextColor}`) }) }}</span>
          </span>
        </template>
        <template #empty>
          {{ $t(options.length || term ? 'cards.labels.noMatch' : 'cards.labels.none') }}
        </template>
        <template #content-bottom>
          <p
            v-if="exact?.archived"
            class="px-2.5 py-1.5 text-xs text-muted"
            data-card-label-note
          >
            <i18n-t keypath="cards.labels.archivedName">
              <template #name>
                <span>“{{ exact.name }}”</span>
              </template>
              <template #settings>
                <NuxtLink
                  :to="`/projects/${card.project.id}/settings?tab=labels`"
                  class="text-primary underline"
                >{{ $t('cards.labels.settingsLink') }}</NuxtLink>
              </template>
            </i18n-t>
          </p>
          <p
            v-else-if="tooLong"
            class="px-2.5 py-1.5 text-xs text-error"
            data-card-label-note
          >
            {{ $t('cards.labels.tooLong', { max: LABEL_NAME_MAX_LENGTH }) }}
          </p>
        </template>
      </USelectMenu>
      <p
        v-if="failed || taken || error"
        class="basis-full text-sm text-error"
        role="alert"
      >
        {{ taken ? $t('projects.labels.nameTaken', { name: taken }) : $t(failed ? 'cards.labels.saveError' : 'cards.labels.loadError') }}
      </p>
      <span
        class="sr-only"
        aria-live="polite"
        data-card-label-status
      >{{ announcement }}</span>
    </dd>
  </div>
</template>
