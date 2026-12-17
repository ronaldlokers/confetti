<script setup lang="ts">
// Archive button of a live issue or epic: it leaves the lists, and the card turns read-only in place.
// `openIssues`: an epic with issues not done yet asks for confirmation first.
const props = defineProps<{ cardKey: string, title: string, panel?: boolean, openIssues?: number }>()
const { pending, setArchived } = useCardArchive()
const open = ref(false)

async function archive() {
  if (await setArchived(props.cardKey, props.title, true)) open.value = false
}
</script>

<template>
  <UModal
    v-if="openIssues"
    v-model:open="open"
    :title="$t('cards.detail.archive.confirm.title', { key: cardKey, title })"
    :description="$t('cards.detail.archive.confirm.description', { count: openIssues }, openIssues)"
    :dismissible="!pending"
    :ui="{ title: 'pe-8' }"
  >
    <UButton
      :aria-label="$t('cards.detail.archive.buttonLabel', { key: cardKey })"
      icon="i-tabler-archive"
      color="neutral"
      variant="ghost"
      size="sm"
      :class="panel ? 'size-7 justify-center p-0 text-dimmed hover:bg-accented hover:text-highlighted' : 'text-muted hover:bg-accented hover:text-highlighted'"
      data-card-archive
    >
      <template v-if="!panel">
        {{ $t('cards.detail.archive.button') }}
      </template>
    </UButton>
    <template #body>
      <div class="flex justify-end gap-2">
        <UButton
          color="neutral"
          variant="ghost"
          :disabled="pending"
          @click="open = false"
        >
          {{ $t('cards.detail.delete.cancel') }}
        </UButton>
        <UButton
          icon="i-tabler-archive"
          :loading="pending"
          data-confirm-archive
          @click="archive"
        >
          {{ $t('cards.detail.archive.button') }}
        </UButton>
      </div>
    </template>
  </UModal>
  <UButton
    v-else
    :aria-label="$t('cards.detail.archive.buttonLabel', { key: cardKey })"
    icon="i-tabler-archive"
    color="neutral"
    variant="ghost"
    size="sm"
    :loading="pending"
    :class="panel ? 'size-7 justify-center p-0 text-dimmed hover:bg-accented hover:text-highlighted' : 'text-muted hover:bg-accented hover:text-highlighted'"
    data-card-archive
    @click="setArchived(props.cardKey, props.title, true)"
  >
    <template v-if="!panel">
      {{ $t('cards.detail.archive.button') }}
    </template>
  </UButton>
</template>
