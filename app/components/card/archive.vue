<script setup lang="ts">
// Archive button of a live issue or epic: it leaves the lists, and the card turns read-only in place.
// `openIssues`: an epic with issues not done yet asks for confirmation first.
const props = defineProps<{ cardKey: string, title: string, panel?: boolean, openIssues?: number, outline?: boolean }>()
const { pending, setArchived } = useCardArchive()
const open = ref(false)
// `outline`: beside the outline buttons of an epics page row, instead of the ghost button of a card header.
const look = computed(() => props.outline
  ? { variant: 'outline' as const, class: 'h-[30px] rounded-lg px-3 text-[13px] font-medium text-highlighted' }
  : { variant: 'ghost' as const, class: props.panel ? 'size-7 justify-center p-0 text-dimmed hover:bg-accented hover:text-highlighted' : 'text-muted hover:bg-accented hover:text-highlighted max-md:size-11 max-md:justify-center' })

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
      :variant="look.variant"
      :size="outline ? 'md' : 'sm'"
      :class="look.class"
      data-card-archive
    >
      <span
        v-if="!panel || outline"
        :class="!outline && 'max-md:hidden'"
      >{{ $t('cards.detail.archive.button') }}</span>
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
    :variant="look.variant"
    :size="outline ? 'md' : 'sm'"
    :loading="pending"
    :class="look.class"
    data-card-archive
    @click="setArchived(props.cardKey, props.title, true)"
  >
    <span
      v-if="!panel || outline"
      :class="!outline && 'max-md:hidden'"
    >{{ $t('cards.detail.archive.button') }}</span>
  </UButton>
</template>
