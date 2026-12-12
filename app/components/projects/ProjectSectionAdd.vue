<script setup lang="ts">
import { useProjectStore } from '~/stores/project'

const props = defineProps<{ projectId: string }>()
const { t } = useI18n()
const store = useProjectStore()
const open = ref(false)
const name = ref('')
const error = ref('')
const pending = ref(false)

watch(open, (isOpen) => {
  if (!isOpen) return
  name.value = ''
  error.value = ''
})

async function submit() {
  const problem = sectionNameProblem(name.value)
  if (problem) {
    error.value = t(problem === 'required' ? 'cards.backlog.sections.nameRequired' : 'cards.backlog.sections.nameTooLong')
    return
  }

  pending.value = true
  error.value = ''
  try {
    await store.addSection(props.projectId, name.value.trim())
    open.value = false
  } catch {
    error.value = t('cards.backlog.sections.error')
  } finally {
    pending.value = false
  }
}
</script>

<template>
  <UButton
    color="neutral"
    variant="outline"
    icon="i-tabler-plus"
    data-add-section
    @click="open = true"
  >
    {{ $t('cards.backlog.sections.add') }}
  </UButton>
  <UModal
    v-model:open="open"
    :title="$t('cards.backlog.sections.addTitle')"
    :description="$t('cards.backlog.sections.addDescription')"
    :dismissible="!pending"
  >
    <template #body>
      <form
        class="space-y-4"
        novalidate
        @submit.prevent="submit"
      >
        <UFormField
          :label="$t('cards.backlog.sections.name')"
          :error="error || undefined"
        >
          <UInput
            v-model="name"
            autofocus
            class="w-full"
            :disabled="pending"
            :aria-invalid="Boolean(error)"
            data-section-name-input
          />
        </UFormField>
        <div class="flex justify-end gap-2">
          <UButton
            color="neutral"
            variant="ghost"
            :disabled="pending"
            @click="open = false"
          >
            {{ $t('cards.backlog.sections.cancel') }}
          </UButton>
          <UButton
            type="submit"
            :loading="pending"
          >
            {{ $t('cards.backlog.sections.submitAdd') }}
          </UButton>
        </div>
      </form>
    </template>
  </UModal>
</template>
