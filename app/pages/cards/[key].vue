<script setup lang="ts">
import { useProjectStore } from '~/stores/project'

const route = useRoute()
const cardKey = String(route.params.key)
const projectStore = useProjectStore()
let currentCard

try {
  currentCard = await projectStore.loadCard(cardKey)
} catch (error) {
  const status = (error as { status?: number }).status
  throw createError({
    statusCode: status === 404 ? 404 : 500,
    statusMessage: status === 404
      ? 'Card not found'
      : 'Unable to load card'
  })
}

useSeoMeta({ title: `[${currentCard.key}] ${currentCard.title}` })
</script>

<template>
  <UContainer class="py-16">
    <UButton
      :to="`/projects/${currentCard.project.id}${currentCard.type === 'epic' ? '/epics' : ''}`"
      icon="i-tabler-arrow-left"
      color="neutral"
      variant="link"
      class="mb-4 px-0"
    >
      {{ $t(currentCard.type === 'epic' ? 'projects.epics.back' : 'cards.detail.backToBacklog', { project: currentCard.project.name }) }}
    </UButton>

    <CardDetail :card="currentCard" />
  </UContainer>
</template>
