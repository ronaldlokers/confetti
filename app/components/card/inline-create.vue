<script setup lang="ts">
import type { CardResponse } from '#shared/contracts/card'
import type { CardBacklogSection } from '#shared/constants/card'

const props = defineProps<{
  projectId: string
  backlogSection: CardBacklogSection
}>()
const emit = defineEmits<{
  created: [card: CardResponse]
}>()

const { t } = useI18n()
const title = ref('')
const open = ref(false)
const pending = ref(false)
const error = ref('')

function begin() {
  open.value = true
  error.value = ''
}

function cancel() {
  title.value = ''
  error.value = ''
  open.value = false
}

async function create() {
  const value = title.value.trim()
  if (!value || value.length > 200) {
    error.value = value ? t('cards.create.titleTooLong') : t('cards.create.titleRequired')
    return
  }

  pending.value = true
  error.value = ''

  try {
    const card = await $fetch<CardResponse>(`/api/v1/projects/${props.projectId}/cards`, {
      method: 'POST',
      body: { title: value, backlogSection: props.backlogSection }
    })
    emit('created', card)
    cancel()
  } catch {
    error.value = t('cards.create.error')
  } finally {
    pending.value = false
  }
}
</script>

<template>
  <div class="mt-2 rounded-lg border border-dotted border-default px-2 py-1 transition-colors hover:border-primary hover:bg-primary/5">
    <form
      v-if="open"
      class="flex items-start gap-2"
      @submit.prevent="create"
    >
      <UInput
        v-model="title"
        class="min-w-0 flex-1"
        :placeholder="$t('cards.create.inlineCreate.placeholder')"
        :aria-label="$t('cards.create.cardTitle')"
        :disabled="pending"
        autofocus
        @keydown.esc.prevent="cancel"
      />
      <UButton
        type="submit"
        size="sm"
        :loading="pending"
      >
        {{ $t('cards.create.inlineCreate.submit') }}
      </UButton>
      <UButton
        type="button"
        size="sm"
        color="neutral"
        variant="ghost"
        :disabled="pending"
        @click="cancel"
      >
        {{ $t('cards.create.cancel') }}
      </UButton>
      <p
        v-if="error"
        class="basis-full text-sm text-error"
        role="alert"
      >
        {{ error }}
      </p>
    </form>
    <UButton
      v-else
      icon="i-tabler-plus"
      color="neutral"
      variant="ghost"
      size="sm"
      block
      class="justify-start px-2 text-muted hover:text-primary"
      @click="begin"
    >
      {{ $t('cards.create.inlineCreate.label') }}
    </UButton>
  </div>
</template>
