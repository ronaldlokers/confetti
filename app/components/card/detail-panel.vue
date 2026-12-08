<script setup lang="ts">
import type { CardDetailResponse } from '#shared/contracts/card'

const props = defineProps<{ cardKey: string }>()
const emit = defineEmits<{
  close: []
  updated: [card: CardDetailResponse]
}>()
const { data: card, error, status } = await useFetch<CardDetailResponse>(
  () => `/api/v1/cards/${encodeURIComponent(props.cardKey)}`,
  { watch: [() => props.cardKey] }
)
</script>

<template>
  <div class="flex h-full flex-col overflow-hidden">
    <header class="-mx-4 flex shrink-0 justify-end border-b border-default bg-default px-4 py-1 lg:-mx-6 lg:px-6">
      <UButton
        :aria-label="$t('cards.detail.close')"
        icon="i-tabler-x"
        color="neutral"
        variant="ghost"
        @click="emit('close')"
      />
    </header>

    <div class="min-h-0 flex-1 overflow-y-auto p-4 lg:p-6">
      <div
        v-if="status === 'pending'"
        class="space-y-4"
        aria-live="polite"
      >
        <USkeleton class="h-10 w-2/3" />
        <USkeleton class="h-32 w-full" />
      </div>
      <UAlert
        v-else-if="error || !card"
        color="error"
        :description="$t('cards.detail.loadError')"
        role="alert"
      />
      <CardDetail
        v-else
        :card="card"
        @updated="emit('updated', $event)"
      />
    </div>
  </div>
</template>

<style scoped>
:deep([data-card-detail] > div),
:deep([data-card-detail] aside) {
  margin-inline: -1rem;
  padding-inline: 1rem;
}

@media (min-width: 1024px) {
  :deep([data-card-detail] > div),
  :deep([data-card-detail] aside) {
    margin-inline: -1.5rem;
    padding-inline: 1.5rem;
  }
}
</style>
