<script setup lang="ts">
import { useProjectStore } from '~/stores/project'

// Deleting a section keeps its cards: an empty one only asks to confirm, one with cards asks where they go.
// Cards that are not in the backlog list (done ones) are only discovered by the server; it answers 422 and
// the dialog then asks for a destination too.
const props = defineProps<{ projectId: string, sectionKey: string | undefined, cardCount: number }>()
const emit = defineEmits<{ close: [deletedKey: string | undefined] }>()
const { t } = useI18n()
const store = useProjectStore()
const toast = useToast()
const open = computed({
  get: () => props.sectionKey !== undefined,
  set: (value) => {
    if (!value && !pending.value) emit('close', undefined)
  }
})
const pending = ref(false)
const hiddenCards = ref(false)
const destinationKey = ref('inbox')
const name = computed(() => props.sectionKey ? store.sectionName(props.sectionKey) : '')
const choices = computed(() => store.sections
  .filter(item => item.key !== props.sectionKey)
  .map(item => ({ value: item.key, label: item.name })))
const destination = computed(() => choices.value.find(item => item.value === destinationKey.value)?.label ?? '')
const asksDestination = computed(() => props.cardCount > 0 || hiddenCards.value)

watch(() => props.sectionKey, () => {
  hiddenCards.value = false
  destinationKey.value = 'inbox'
})

async function submit() {
  if (!props.sectionKey || pending.value) return
  const key = props.sectionKey
  pending.value = true
  try {
    await store.deleteSection(props.projectId, key, asksDestination.value ? destinationKey.value : undefined)
    emit('close', key)
  } catch (cause) {
    if (!asksDestination.value && (cause as { statusCode?: number }).statusCode === 422) {
      hiddenCards.value = true
    } else {
      toast.add({ title: t('cards.backlog.sections.deleteError.title'), description: t('cards.backlog.sections.deleteError.description'), color: 'error' })
    }
  } finally {
    pending.value = false
  }
}
</script>

<template>
  <UModal
    v-model:open="open"
    :title="$t('cards.backlog.sections.deleteTitle', { section: name })"
    :description="asksDestination
      ? (cardCount ? $t('cards.backlog.sections.deleteHolds', { count: cardCount }, cardCount) : $t('cards.backlog.sections.deleteHoldsDone'))
      : $t('cards.backlog.sections.deleteEmpty')"
    :dismissible="!pending"
    :content="{ onCloseAutoFocus: (event: Event) => event.preventDefault() }"
  >
    <template #body>
      <form
        class="space-y-4"
        data-section-delete
        @submit.prevent="submit"
      >
        <template v-if="asksDestination">
          <label class="flex flex-col gap-1.5 text-sm font-medium text-highlighted">
            {{ $t('cards.backlog.sections.moveCardsTo') }}
            <select
              v-model="destinationKey"
              class="h-9 w-full rounded-lg border border-default bg-default px-2.5 text-sm text-highlighted outline-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/30"
              :disabled="pending"
              data-section-destination
            >
              <option
                v-for="choice in choices"
                :key="choice.value"
                :value="choice.value"
              >
                {{ choice.label }}
              </option>
            </select>
          </label>
          <p
            class="text-sm text-muted"
            role="status"
            data-delete-summary
          >
            {{ cardCount
              ? $t('cards.backlog.sections.deleteSummary', { count: cardCount, destination, section: name }, cardCount)
              : $t('cards.backlog.sections.deleteSummaryDone', { destination, section: name }) }}
          </p>
        </template>
        <div class="flex justify-end gap-2">
          <UButton
            color="neutral"
            variant="ghost"
            :disabled="pending"
            @click="emit('close', undefined)"
          >
            {{ $t('cards.backlog.sections.cancel') }}
          </UButton>
          <UButton
            type="submit"
            color="error"
            :loading="pending"
            data-confirm-delete
          >
            {{ $t('cards.backlog.sections.delete') }}
          </UButton>
        </div>
      </form>
    </template>
  </UModal>
</template>
