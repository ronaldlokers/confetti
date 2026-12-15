<script setup lang="ts">
import type { CardDetailResponse } from '#shared/contracts/card'
import type { LabelListResponse } from '#shared/contracts/label'
import { useProjectStore } from '~/stores/project'

type CardLabel = CardDetailResponse['labels'][number]

const props = defineProps<{ card: CardDetailResponse }>()
const { t } = useI18n()
const store = useProjectStore()
// Archived labels are left out, so they are never offered for a new assignment.
const { data, status, error } = useLazyFetch<LabelListResponse>(() => `/api/v1/projects/${props.card.project.id}/labels`)
const options = computed(() => data.value?.items.map(({ id, name, color, archived }) => ({ id, name, color, archived })) ?? [])
const selected = computed(() => props.card.labels.filter(label => !label.archived).map(label => label.id))
const failed = ref(false)
const announcement = ref('')

async function toggle(label: CardLabel, assigned: boolean) {
  failed.value = false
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
        :model-value="selected"
        :items="options"
        value-key="id"
        label-key="name"
        multiple
        :search-input="{ placeholder: $t('cards.labels.search') }"
        :disabled="status === 'pending' || Boolean(error)"
        :trailing-icon="false"
        :content="{ align: 'start' }"
        :ui="{ content: 'min-w-52' }"
        variant="ghost"
        size="xs"
        :aria-label="$t('cards.labels.change', { key: card.key })"
        class="h-6 cursor-pointer px-1.5 text-xs text-dimmed hover:bg-wash hover:text-highlighted focus:bg-wash focus:text-highlighted"
        data-card-label-trigger
        @update:model-value="onSelect"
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
        <template #empty>
          {{ $t(options.length ? 'cards.labels.noMatch' : 'cards.labels.none') }}
        </template>
      </USelectMenu>
      <p
        v-if="failed || error"
        class="basis-full text-sm text-error"
        role="alert"
      >
        {{ $t(failed ? 'cards.labels.saveError' : 'cards.labels.loadError') }}
      </p>
      <span
        class="sr-only"
        aria-live="polite"
        data-card-label-status
      >{{ announcement }}</span>
    </dd>
  </div>
</template>
