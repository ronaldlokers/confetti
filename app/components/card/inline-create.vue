<script setup lang="ts">
import type { CardPriority } from '#shared/constants/card'
import type { CardResponse } from '#shared/contracts/card'
import { useProjectStore } from '~/stores/project'

const props = defineProps<{
  projectId: string
  backlogSection: string
}>()
const emit = defineEmits<{
  created: [card: CardResponse]
}>()

const { t } = useI18n()
const projectStore = useProjectStore()
const title = ref('')
const open = ref(false)
const dueOpen = ref(false)
const priorityOpen = ref(false)
const typeOpen = ref(false)
const estimateOpen = ref(false)
const estimate = ref<number | null>(null)
const dueDate = ref<string | null>(null)
const priority = ref<CardPriority>(null)
const cardTypeId = ref<string | null>(null)
const pending = ref(false)
const error = ref('')

const input = useTemplateRef<HTMLInputElement>('input')

const { types } = useMainCardTypes(props.projectId)
// The full dialog takes over for a type that needs an epic: the inline field has no place for one.
const handoff = ref(false)
const initial = computed(() => ({ title: title.value.trim(), backlogSection: props.backlogSection, cardTypeId: cardTypeId.value, estimate: estimate.value, dueDate: dueDate.value, priority: priority.value }))

function created(card: CardResponse) {
  emit('created', card)
  cancel()
}

async function begin() {
  open.value = true
  error.value = ''
  await nextTick()
  input.value?.focus()
}

function cancel() {
  cardTypeId.value = null
  estimate.value = null
  dueDate.value = null
  priority.value = null
  title.value = ''
  error.value = ''
  open.value = false
}

function onFocusOut(event: FocusEvent) {
  // The menus and calendar are portalled outside the form.
  if (handoff.value || estimateOpen.value || estimate.value || dueOpen.value || typeOpen.value || priorityOpen.value || title.value.trim() || cardTypeId.value || priority.value || dueDate.value) return
  if (event.relatedTarget instanceof Node && (event.currentTarget as HTMLElement).contains(event.relatedTarget)) return
  cancel()
}

const estimatePicker = useTemplateRef('estimatePicker')

async function create() {
  if (estimatePicker.value?.invalid) return
  const value = title.value.trim()
  if (!value || value.length > 200) {
    error.value = value ? t('cards.create.titleTooLong') : t('cards.create.titleRequired')
    return
  }

  const type = types.value.find(item => item.id === cardTypeId.value) ?? types.value.find(item => !item.archived)
  if (type?.parentRequired) {
    handoff.value = true
    return
  }

  pending.value = true
  error.value = ''

  try {
    const card = await projectStore.createCard(props.projectId, {
      title: value,
      backlogSection: props.backlogSection,
      ...(cardTypeId.value && { cardTypeId: cardTypeId.value }),
      estimate: estimate.value,
      dueDate: dueDate.value,
      priority: priority.value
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
  <!-- Option C from the design review: a quiet "+ Add issue" text button under the list that turns into a light field in place. -->
  <div data-inline-create>
    <form
      v-if="open"
      class="flex flex-col gap-1.5 border-t border-default py-1 pe-2.5 ps-1 pb-3"
      @submit.prevent="create"
      @focusout="onFocusOut"
    >
      <div
        class="flex h-10 items-center gap-2.5 ps-[22px] text-sm"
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
          class="h-8 min-w-0 flex-1 rounded-md border border-default bg-default px-2 text-highlighted outline-none placeholder:text-dimmed focus:border-primary focus:ring-3 focus:ring-primary/10"
          :placeholder="$t('cards.create.inlineCreate.placeholder')"
          :aria-label="$t('cards.create.cardTitle')"
          :disabled="pending"
          @keydown.esc.prevent="cancel"
        >
        <span
          class="hidden shrink-0 items-center gap-1.5 text-[11.5px] whitespace-nowrap text-dimmed sm:inline-flex"
          aria-hidden="true"
        >
          <UKbd value="Enter" />{{ $t('cards.create.inlineCreate.add') }}
          <UKbd value="Esc" />{{ $t('cards.create.cancel').toLowerCase() }}
        </span>
      </div>
      <div
        role="group"
        :aria-label="$t('cards.kind.optional')"
        class="flex flex-wrap items-center gap-1.5 md:ps-[46px]"
      >
        <CardTypePicker
          v-model="cardTypeId"
          v-model:open="typeOpen"
          :project-id="props.projectId"
          compact
          :disabled="pending"
        />
        <CardPriorityPicker
          v-model="priority"
          v-model:open="priorityOpen"
          compact
          :disabled="pending"
        />
        <CardEstimatePicker
          ref="estimatePicker"
          v-model="estimate"
          v-model:open="estimateOpen"
          :disabled="pending"
        />
        <CardDuePicker
          v-model="dueDate"
          v-model:open="dueOpen"
          :disabled="pending"
        />
        <span class="ms-1 hidden text-xs text-dimmed md:inline">{{ $t(cardTypeId || priority || dueDate || estimate ? 'cards.kind.chosen' : 'cards.kind.defaults') }}</span>
      </div>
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
      :aria-label="$t('cards.create.inlineCreate.ariaLabel', { section: projectStore.sectionName(backlogSection) })"
      @click="begin"
    >
      <UIcon
        name="i-tabler-plus"
        class="size-3.5 text-dimmed group-hover/create:text-primary"
        aria-hidden="true"
      />
      {{ $t('cards.create.inlineCreate.label') }}
    </button>
    <CardCreateModal
      v-if="handoff"
      v-model:open="handoff"
      :project-id="props.projectId"
      :initial="initial"
      @created="created"
    />
  </div>
</template>
