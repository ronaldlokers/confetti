<script setup lang="ts">
import type { CardResponse } from '#shared/contracts/card'
import type { CardBacklogSection } from '#shared/constants/card'
import { useProjectStore } from '~/stores/project'

const props = defineProps<{
  projectId: string
  backlogSection: CardBacklogSection
}>()
const emit = defineEmits<{
  created: [card: CardResponse]
}>()

const { t } = useI18n()
const projectStore = useProjectStore()
const title = ref('')
const open = ref(false)
const pending = ref(false)
const error = ref('')

const input = useTemplateRef<HTMLInputElement>('input')

async function begin() {
  open.value = true
  error.value = ''
  await nextTick()
  input.value?.focus()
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
    const card = await projectStore.createCard(props.projectId, value, props.backlogSection)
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
  <!-- Option C from the design review: a quiet "+ Add issue" text button under the list that turns into a light field in place. -->
  <div data-inline-create>
    <form
      v-if="open"
      class="mt-1.5"
      @submit.prevent="create"
    >
      <label
        class="flex h-10 items-center gap-2.5 rounded-[10px] border border-default bg-elevated ps-[13px] pe-2.5 text-sm focus-within:border-primary"
        data-inline-create-field
      >
        <UIcon
          name="i-tabler-plus"
          class="size-3.5 shrink-0 text-primary"
          aria-hidden="true"
        />
        <input
          ref="input"
          v-model="title"
          class="min-w-0 flex-1 bg-transparent text-highlighted outline-none placeholder:text-dimmed"
          :placeholder="$t('cards.create.inlineCreate.placeholder')"
          :aria-label="$t('cards.create.cardTitle')"
          :disabled="pending"
          @keydown.esc.prevent="cancel"
          @blur="!title.trim() && cancel()"
        >
        <span
          class="hidden shrink-0 items-center gap-1.5 text-[11.5px] whitespace-nowrap text-dimmed sm:inline-flex"
          aria-hidden="true"
        >
          <UKbd value="Enter" />{{ $t('cards.create.inlineCreate.add') }}
          <UKbd value="Esc" />{{ $t('cards.create.cancel').toLowerCase() }}
        </span>
      </label>
      <p
        v-if="error"
        class="mt-1 px-1 text-sm text-error"
        role="alert"
      >
        {{ error }}
      </p>
    </form>
    <button
      v-else
      type="button"
      class="group/create mt-1.5 inline-flex h-[30px] items-center gap-2 rounded-lg ps-[13px] pe-2.5 text-[13px] text-muted hover:bg-accented hover:text-highlighted focus-visible:outline-2 focus-visible:outline-primary"
      :aria-label="$t('cards.create.inlineCreate.ariaLabel', { section: $t(`cards.detail.backlogSection.${backlogSection}`) })"
      @click="begin"
    >
      <UIcon
        name="i-tabler-plus"
        class="size-3.5 text-dimmed group-hover/create:text-primary"
        aria-hidden="true"
      />
      {{ $t('cards.create.inlineCreate.label') }}
    </button>
  </div>
</template>
