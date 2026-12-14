<script setup lang="ts">
import { useProjectStore } from '~/stores/project'

// Delete button with a confirmation naming the card. The dialog opens on Cancel, so Enter or Space alone never
// deletes; Escape or Cancel returns focus to the button. Hard delete: an issue takes its tasks along, an epic
// releases its issues.
const props = defineProps<{ cardKey: string, title: string, type: 'issue' | 'epic', count: number, panel?: boolean }>()
const emit = defineEmits<{ deleted: [] }>()
const { t } = useI18n()
const store = useProjectStore()
const toast = useToast()
const open = ref(false)
const pending = ref(false)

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
    :title="$t('cards.detail.delete.title', { key: cardKey, title })"
    :description="$t(`cards.detail.delete.${type}`, { count }, count)"
    :dismissible="!pending"
    :ui="{ title: 'pe-8' }"
  >
    <UButton
      :aria-label="$t('cards.detail.delete.buttonLabel', { key: cardKey })"
      icon="i-tabler-trash"
      color="neutral"
      variant="ghost"
      size="sm"
      :class="panel ? 'size-7 justify-center p-0 text-dimmed' : 'text-muted'"
      data-card-delete
    >
      <template v-if="!panel">
        {{ $t('cards.detail.delete.button') }}
      </template>
    </UButton>
    <template #body>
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
