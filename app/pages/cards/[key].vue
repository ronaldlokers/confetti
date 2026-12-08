<script setup lang="ts">
import type { CardDetailResponse } from '#shared/contracts/card'

const route = useRoute()
const cardKey = String(route.params.key)
const { data: card, error } = await useFetch<CardDetailResponse>(
  `/api/v1/cards/${encodeURIComponent(cardKey)}`
)

if (error.value) {
  throw createError({
    statusCode: error.value.status === 404 ? 404 : 500,
    statusMessage: error.value.status === 404
      ? 'Card not found'
      : 'Unable to load card'
  })
}

if (!card.value) {
  throw createError({ statusCode: 404, statusMessage: 'Card not found' })
}

const currentCard = card.value

useSeoMeta({ title: `[${currentCard.key}] ${currentCard.title}` })
</script>

<template>
  <UContainer class="py-16">
    <UButton
      :to="`/projects/${currentCard.project.id}`"
      icon="i-tabler-arrow-left"
      color="neutral"
      variant="link"
      class="mb-4 px-0"
    >
      {{ $t('cards.detail.backToBacklog', { project: currentCard.project.name }) }}
    </UButton>

    <CardDetail :card="currentCard" />
  </UContainer>
</template>
