<script setup lang="ts">
import { useProjectStore } from '~/stores/project'

const props = defineProps<{ cardKey: string }>()
const emit = defineEmits<{ close: [] }>()
const projectStore = useProjectStore()
const card = computed(() => projectStore.cardDetailByKey(props.cardKey))
const error = ref<unknown>()
const status = ref<'pending' | 'success' | 'error'>('pending')
let loadVersion = 0

async function loadCard() {
  const currentLoad = ++loadVersion
  status.value = 'pending'
  error.value = undefined

  try {
    await projectStore.loadCard(props.cardKey)
    if (currentLoad !== loadVersion) return
    status.value = 'success'
  } catch (cause) {
    if (currentLoad !== loadVersion) return
    error.value = cause
    status.value = 'error'
  }
}

watch(() => props.cardKey, loadCard, { immediate: true })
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
