<script setup lang="ts">
// Archive button of a live issue: it leaves the backlog and board, and the card turns read-only in place.
const props = defineProps<{ cardKey: string, title: string, panel?: boolean }>()
const { pending, setArchived } = useCardArchive()
</script>

<template>
  <UButton
    :aria-label="$t('cards.detail.archive.buttonLabel', { key: cardKey })"
    icon="i-tabler-archive"
    color="neutral"
    variant="ghost"
    size="sm"
    :loading="pending"
    :class="panel ? 'size-7 justify-center p-0 text-dimmed' : 'text-muted'"
    data-card-archive
    @click="setArchived(props.cardKey, props.title, true)"
  >
    <template v-if="!panel">
      {{ $t('cards.detail.archive.button') }}
    </template>
  </UButton>
</template>
