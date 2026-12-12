<script setup lang="ts">
import { useProjectStore } from '~/stores/project'

// The section name as a field in its header: Enter saves, Escape cancels. `done` fires either way, so the
// caller can put focus back on the button that opened it.
const props = defineProps<{ projectId: string, sectionKey: string }>()
const emit = defineEmits<{ done: [] }>()
const { t } = useI18n()
const store = useProjectStore()
const name = ref(store.sectionName(props.sectionKey))
const error = ref('')
const pending = ref(false)
const input = useTemplateRef<HTMLInputElement>('input')

onMounted(() => {
  input.value?.focus()
  input.value?.select()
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
    await store.renameSection(props.projectId, props.sectionKey, name.value.trim())
    emit('done')
  } catch {
    error.value = t('cards.backlog.sections.error')
  } finally {
    pending.value = false
  }
}
</script>

<template>
  <form
    class="flex min-w-0 flex-wrap items-center gap-1.5"
    novalidate
    data-section-rename
    @submit.prevent="submit"
    @keydown.esc.stop.prevent="emit('done')"
  >
    <input
      ref="input"
      v-model="name"
      type="text"
      class="h-8 w-52 max-w-full rounded-lg border border-primary bg-elevated px-2.5 text-[13px] text-highlighted outline-none ring-3 ring-primary/20"
      :aria-label="$t('cards.backlog.sections.renameLabel')"
      :aria-invalid="Boolean(error)"
      :aria-describedby="error ? `section-rename-error-${sectionKey}` : undefined"
      :disabled="pending"
    >
    <UButton
      type="submit"
      size="sm"
      :loading="pending"
    >
      {{ $t('cards.backlog.sections.save') }}
    </UButton>
    <UButton
      size="sm"
      color="neutral"
      variant="ghost"
      :disabled="pending"
      @click="emit('done')"
    >
      {{ $t('cards.backlog.sections.cancel') }}
    </UButton>
    <p
      v-if="error"
      :id="`section-rename-error-${sectionKey}`"
      class="basis-full text-xs text-error"
      role="alert"
    >
      {{ error }}
    </p>
  </form>
</template>
