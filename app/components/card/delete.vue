<script setup lang="ts">
import { useProjectStore } from '~/stores/project'

// Delete button with a confirmation naming the card. The dialog opens on Cancel, so Enter or Space alone never
// deletes; Escape or Cancel returns focus to the button. Hard delete: an issue takes its tasks along, an epic
// releases its issues. `archivable`: a live issue with work in it, where the dialog offers Archive first (and
// opens on it) with "Delete permanently" as the second choice.
const props = defineProps<{ cardKey: string, title: string, type: 'issue' | 'epic', count: number, panel?: boolean, archivable?: boolean }>()
const emit = defineEmits<{ deleted: [] }>()
const { t } = useI18n()
const store = useProjectStore()
const toast = useToast()
const open = ref(false)
const pending = ref(false)
const archive = useCardArchive()

// The work dialog opens on Archive, the safe choice, so Enter alone archives.
function focusArchive(event: Event) {
  event.preventDefault()
  document.querySelector<HTMLElement>('[data-delete-archive]')?.focus()
}

const workContent = { onOpenAutoFocus: focusArchive }

async function archiveInstead() {
  if (await archive.setArchived(props.cardKey, props.title, true)) open.value = false
}

async function confirm() {
  if (pending.value) return
  pending.value = true
  try {
    await store.deleteCard(props.cardKey)
    open.value = false
    toast.add({ title: t('cards.detail.delete.done', { key: props.cardKey, title: props.title }), color: 'success' })
    emit('deleted')
  } catch {
    toast.add({
      title: t('cards.detail.delete.error.title'),
      description: t('cards.detail.delete.error.description'),
      color: 'error'
    })
  } finally {
    pending.value = false
  }
}
</script>

<template>
  <UModal
    v-model:open="open"
    :title="archivable ? $t('cards.detail.delete.work.title', { key: cardKey }) : $t('cards.detail.delete.title', { key: cardKey, title })"
    :description="archivable ? $t('cards.detail.delete.work.archiveFirst') : $t(`cards.detail.delete.${type}`, { count }, count)"
    :dismissible="!pending && !archive.pending.value"
    :ui="{ title: 'pe-8' }"
    :content="archivable ? workContent : undefined"
  >
    <UButton
      :aria-label="$t('cards.detail.delete.buttonLabel', { key: cardKey })"
      icon="i-tabler-trash"
      color="neutral"
      variant="ghost"
      size="sm"
      :class="panel ? 'size-7 justify-center p-0 text-dimmed hover:bg-accented hover:text-highlighted' : 'text-muted hover:bg-accented hover:text-highlighted max-md:size-11 max-md:justify-center'"
      data-card-delete
    >
      <span
        v-if="!panel"
        class="max-md:hidden"
      >{{ $t('cards.detail.delete.button') }}</span>
    </UButton>
    <template
      v-if="archivable"
      #body
    >
      <p
        class="text-sm text-muted"
        data-delete-warning
      >
        {{ $t('cards.detail.delete.work.issue', { count }, count) }}
      </p>
      <div class="mt-4 flex flex-wrap items-center gap-2">
        <UButton
          color="error"
          variant="ghost"
          :loading="pending"
          :disabled="archive.pending.value"
          data-confirm-delete
          @click="confirm"
        >
          {{ $t('cards.detail.delete.work.deletePermanently') }}
        </UButton>
        <span class="flex-1" />
        <UButton
          color="neutral"
          variant="ghost"
          :disabled="pending || archive.pending.value"
          @click="open = false"
        >
          {{ $t('cards.detail.delete.cancel') }}
        </UButton>
        <UButton
          icon="i-tabler-archive"
          :loading="archive.pending.value"
          :disabled="pending"
          data-delete-archive
          @click="archiveInstead"
        >
          {{ $t('cards.detail.archive.button') }}
        </UButton>
      </div>
    </template>
    <template
      v-else
      #body
    >
      <p
        class="text-sm text-muted"
        data-delete-warning
      >
        {{ $t('cards.detail.delete.permanent') }}
      </p>
      <div class="mt-4 flex justify-end gap-2">
        <UButton
          color="neutral"
          variant="ghost"
          :disabled="pending"
          @click="open = false"
        >
          {{ $t('cards.detail.delete.cancel') }}
        </UButton>
        <UButton
          color="error"
          :loading="pending"
          data-confirm-delete
          @click="confirm"
        >
          {{ $t('cards.detail.delete.confirm', { key: cardKey }) }}
        </UButton>
      </div>
    </template>
  </UModal>
</template>
