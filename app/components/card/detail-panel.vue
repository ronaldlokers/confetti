<script setup lang="ts">
import { useProjectStore } from '~/stores/project'

const props = defineProps<{ cardKey: string }>()
const emit = defineEmits<{ close: [] }>()
const projectStore = useProjectStore()
const { role, canEdit } = useProjectAccess()
const cardLink = useContextualCardLink()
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
  <div class="flex h-full flex-col gap-[18px] overflow-y-auto bg-elevated px-5 pt-4 pb-6">
    <header class="flex shrink-0 items-center gap-2">
      <template v-if="card?.parentCardKey">
        <NuxtLink
          :to="cardLink(card.parentCardKey)"
          class="rounded text-[13px] text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-primary"
        >
          {{ card.parentCardKey }}
        </NuxtLink>
        <span class="text-dimmed">/</span>
      </template>
      <CardKey
        :card-key="cardKey"
        class="text-[13px]"
      />
      <span
        v-if="card"
        class="flex items-center gap-1 text-xs text-dimmed"
        data-card-type
      >
        <CardTypeIcon
          v-if="card.type !== 'issue'"
          :type="card.type"
          class="size-3.5"
        />
        <span>{{ $t(`cards.detail.type.${card.type}`) }}</span>
      </span>
      <span class="flex-1" />
      <ProjectsViewerTag v-if="role === 'viewer'" />
      <NuxtLink
        :to="`/cards/${cardKey}`"
        class="box-content inline-flex h-7 items-center gap-1.5 rounded-lg border border-default bg-elevated px-2 text-xs font-medium text-primary focus-visible:outline-2 focus-visible:outline-primary"
      >
        {{ $t('cards.detail.openPage') }}
        <UIcon
          name="i-tabler-arrow-up-right"
          class="size-3"
          aria-hidden="true"
        />
      </NuxtLink>
      <CardWatch
        v-if="card"
        :card="card"
        panel
      />
      <CardArchive
        v-if="card && card.type !== 'task' && !card.archivedAt && canEdit"
        :card-key="card.key"
        :title="card.title"
        :open-issues="openIssues(card)"
        panel
      />
      <CardDelete
        v-if="card && card.type !== 'task' && canEdit"
        :card-key="card.key"
        :title="card.title"
        :type="card.type"
        :count="card.type === 'epic' ? card.issues.length : card.tasks.length"
        :archivable="offersArchive(card)"
        panel
        @deleted="emit('close')"
      />
      <UButton
        :aria-label="$t('cards.detail.close')"
        icon="i-tabler-x"
        color="neutral"
        variant="ghost"
        class="size-7 justify-center p-0 text-dimmed"
        :ui="{ leadingIcon: 'size-[15px]' }"
        @click="emit('close')"
      />
    </header>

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
      panel
    />
  </div>
</template>
