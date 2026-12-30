<script setup lang="ts">
import type { CardResponse } from '#shared/contracts/card'

// Header button plus the C shortcut; also meant for the project overview.
defineProps<{ projectId: string, linkToast?: boolean }>()
const emit = defineEmits<{ created: [card: CardResponse] }>()
const open = ref(false)
defineExpose({
  show: () => {
    open.value = true
  }
})

// defineShortcuts ignores keys typed into inputs, textareas and contenteditables, and keys with modifiers.
const shortcuts = useCharacterShortcut('c', () => {
  open.value = true
})
</script>

<template>
  <UButton
    icon="i-tabler-plus"
    :aria-keyshortcuts="shortcuts ? 'C' : undefined"
    data-new-issue
    @click="open = true"
  >
    <span class="max-lg:sr-only">{{ $t('projects.detail.newIssue') }}</span>
    <UKbd
      v-if="shortcuts"
      value="C"
      variant="onPrimary"
      class="hidden sm:inline-flex"
      aria-hidden="true"
    />
  </UButton>
  <CardCreateModal
    v-model:open="open"
    :project-id="projectId"
    :link-toast="linkToast"
    @created="emit('created', $event)"
  />
</template>
