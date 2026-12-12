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

const { t } = useI18n()
useState('card-project-id').value = currentCard.project.id
const projectPath = `/projects/${currentCard.project.id}`
const isEpic = currentCard.type === 'epic'
const breadcrumb = [
  { label: currentCard.project.name, to: projectPath },
  isEpic
    ? { label: t('projects.epics.title'), to: `${projectPath}/epics` }
    : { label: t('projects.detail.backlog'), to: `${projectPath}/backlog` },
  { label: currentCard.key }
]
</script>

<template>
  <AppPage
    :breadcrumb="breadcrumb"
    :prefix="currentCard.key.slice(0, currentCard.key.lastIndexOf('-'))"
  >
    <CardDetail :card="currentCard" />
  </AppPage>
</template>
