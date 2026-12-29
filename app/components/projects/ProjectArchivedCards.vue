<script setup lang="ts">
import type { CardSummaryResponse } from '#shared/contracts/card'
import { useProjectStore } from '~/stores/project'

// The backlog's Archived filter: archived issues, most recently archived first, narrowed by the search and the other
// filters, each with Restore. Any archive or restore (here or in the card panel) reloads the list.
const props = defineProps<{ projectId: string, query: string }>()
const { locale } = useI18n()
const timeZone = useTimeZone()
const cardFilter = useCardFilters(props.projectId, 'archived')
const cardLink = useContextualCardLink()
const { pending, setArchived } = useCardArchive()
const store = useProjectStore()
// Client-only, like the label filter: a server fetch would hold back the render (hydration mismatch).
const { data, status } = useLazyFetch<CardSummaryResponse[]>(`/api/v1/projects/${props.projectId}/cards`, {
  key: `archived-cards-${props.projectId}`,
  query: { archived: 'true' },
  server: false,
  watch: [() => store.activityVersion]
})
const cards = computed(() => (data.value ?? []).filter(card => matchesBacklogSearch(card, props.query) && cardFilter.matches(card)))
</script>

<template>
  <ProjectsProjectFilterSummary
    v-if="status === 'success'"
    :project-id="projectId"
    :shown="cards.length"
    :total="cards.length"
    :assignees="(data ?? []).flatMap(card => card.assignees ?? [])"
  />
  <UAlert
    v-if="status === 'error'"
    color="error"
    :description="$t('cards.filters.archivedLoadError')"
    role="alert"
  />
  <section
    v-else
    class="flex flex-col rounded-xl border border-default bg-elevated"
    aria-labelledby="backlog-archived"
    data-archived-list
  >
    <div class="flex min-h-12 flex-wrap items-center gap-x-2 px-4">
      <h2
        id="backlog-archived"
        class="text-sm font-semibold text-highlighted"
      >
        {{ $t('cards.filters.archivedHeading') }}
      </h2>
      <span class="text-xs text-dimmed tabular-nums">{{ $t('cards.filters.archivedCount', { count: cards.length }, cards.length) }}</span>
      <span class="flex-1" />
      <span class="text-xs text-dimmed max-md:hidden">{{ $t('cards.filters.archivedHint') }}</span>
    </div>
    <USkeleton
      v-if="status !== 'success'"
      class="mx-4 mb-3 h-5"
    />
    <p
      v-else-if="!cards.length"
      class="border-t border-default px-4 py-3 text-[13px] text-dimmed"
    >
      {{ $t('cards.filters.archivedEmpty') }}
    </p>
    <ul v-else>
      <li
        v-for="card in cards"
        :key="card.id"
        class="flex min-h-11 items-center gap-3 border-t border-default px-4 text-[13px]"
        :data-archived-card="card.key"
      >
        <CardKey
          :card-key="card.key"
          class="shrink-0 text-xs"
        />
        <NuxtLink
          :to="cardLink(card.key)"
          class="min-w-0 flex-1 truncate rounded text-highlighted hover:underline focus-visible:outline-2 focus-visible:outline-primary"
        >
          {{ card.title }}
        </NuxtLink>
        <span
          v-if="card.epic"
          class="inline-flex h-6 max-w-40 items-center rounded-md bg-accented px-2 max-md:hidden"
        >
          <CardEpicLabel :epic="card.epic" />
        </span>
        <time
          v-if="card.archivedAt"
          :datetime="card.archivedAt"
          class="shrink-0 text-xs text-dimmed max-sm:hidden"
        >{{ $t('cards.filters.archivedAt', { date: formatDate(card.archivedAt, locale, timeZone) }) }}</time>
        <UButton
          icon="i-tabler-restore"
          color="neutral"
          variant="outline"
          size="xs"
          :disabled="pending"
          :aria-label="$t('cards.detail.archive.restoreLabel', { key: card.key })"
          data-archived-restore
          @click="setArchived(card.key, card.title, false)"
        >
          {{ $t('cards.detail.archive.restore') }}
        </UButton>
      </li>
    </ul>
  </section>
</template>
