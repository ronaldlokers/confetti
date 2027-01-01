<script setup lang="ts">
import type { Form, FormSubmitEvent } from '@nuxt/ui'
import { z } from 'zod'

import { allowsParent, type CardPriority } from '#shared/constants/card'
import { estimateSchema, dueDateSchema, prioritySchema } from '#shared/contracts/card'
import type { CardResponse, EpicSummaryResponse } from '#shared/contracts/card'
import { useProjectStore } from '~/stores/project'

const props = defineProps<{
  projectId: string
  // The success toast links to the new card (for pages where it is not already on screen).
  linkToast?: boolean
  // What inline create had filled in when it handed over; the card then goes through the store into that section.
  initial?: { title: string, backlogSection: string, cardTypeId: string | null, estimate: number | null, dueDate: string | null, priority: CardPriority }
}>()
const open = defineModel<boolean>('open', { default: false })
const emit = defineEmits<{
  created: [card: CardResponse]
}>()

const { t } = useI18n()
const toast = useToast()
const projectStore = useProjectStore()

const schema = z.object({
  estimate: estimateSchema,
  dueDate: dueDateSchema,
  priority: prioritySchema,
  cardTypeId: z.uuid().nullable(),
  epicKey: z.string().nullable(),
  title: z
    .string()
    .trim()
    .min(1, t('cards.create.titleRequired'))
    .max(200, t('cards.create.titleTooLong')),
  description: z
    .string()
    .max(10_000, t('cards.create.descriptionTooLong'))
})

type Schema = z.output<typeof schema>

const state = reactive<Schema>({
  estimate: null,
  dueDate: null,
  priority: null,
  cardTypeId: null,
  epicKey: null,
  title: '',
  description: ''
})

const form = useTemplateRef<Form<typeof schema>>('form')
const discardOpen = ref(false)
const pending = ref(false)
const error = ref('')
const dirty = computed(() => state.estimate !== null || state.dueDate !== null || state.priority !== null || state.cardTypeId !== null || state.epicKey !== null || state.title.length > 0 || state.description.length > 0)

const { types, refresh: refreshTypes } = useMainCardTypes(props.projectId)
const { data: epics, refresh: refreshEpics } = useLazyFetch<EpicSummaryResponse[]>(`/api/v1/projects/${props.projectId}/epics`, {
  key: `create-epics-${props.projectId}`,
  server: false,
  immediate: false
})
const type = computed(() => types.value.find(item => item.id === state.cardTypeId) ?? types.value.find(item => !item.archived))
const epicOptions = computed(() => (epics.value ?? [])
  .filter(epic => type.value && allowsParent(type.value, epic.cardType?.id))
  .map(epic => ({ label: `${epic.key} ${epic.title}`, value: epic.key })))
const showEpic = computed(() => type.value?.parentRequired || epicOptions.value.length > 0)
const epicItems = computed(() => type.value?.parentRequired
  ? epicOptions.value
  : [{ label: t('projects.epics.none'), value: null }, ...epicOptions.value])
const epicMissing = ref(false)
watch(() => state.epicKey, () => (epicMissing.value = false))
// Another type may not allow the chosen epic.
watch(() => type.value?.id, () => {
  if (state.epicKey && !epicOptions.value.some(option => option.value === state.epicKey)) state.epicKey = null
})

watch(open, (value) => {
  if (!value) return
  void refreshTypes()
  void refreshEpics()
  if (props.initial) {
    const { backlogSection: _, ...filled } = props.initial
    Object.assign(state, filled)
  }
}, { immediate: true })

function resetForm() {
  state.estimate = null
  state.dueDate = null
  state.priority = null
  state.cardTypeId = null
  state.epicKey = null
  epicMissing.value = false
  state.title = ''
  state.description = ''
  error.value = ''
  form.value?.clear()
}

function close() {
  resetForm()
  open.value = false
}

function requestClose() {
  if (pending.value) {
    return
  }

  if (dirty.value) {
    discardOpen.value = true
    return
  }

  close()
}

function setOpen(value: boolean) {
  if (value) {
    open.value = true
  } else {
    requestClose()
  }
}

function discard() {
  discardOpen.value = false
  close()
}

async function submitWithShortcut() {
  if (!pending.value) {
    await form.value?.submit()
  }
}

const estimatePicker = useTemplateRef('estimatePicker')

async function createCard(event: FormSubmitEvent<Schema>) {
  if (estimatePicker.value?.invalid) return
  if (type.value?.parentRequired && !state.epicKey) {
    epicMissing.value = true
    return
  }
  pending.value = true
  error.value = ''

  try {
    // No type chosen: the server gives the project's first one.
    const { cardTypeId, epicKey, ...data } = event.data
    const input = {
      ...data,
      ...(cardTypeId && { cardTypeId }),
      ...(epicKey && { epicKey }),
      backlogSection: props.initial?.backlogSection ?? 'inbox'
    }
    const card = props.initial
      ? await projectStore.createCard(props.projectId, input)
      : await postOnce<CardResponse>(`/api/v1/projects/${props.projectId}/cards`, input)

    toast.add({
      title: t('cards.create.success.title'),
      description: t('cards.create.success.description', { key: card.key, title: card.title }),
      color: 'success',
      actions: props.linkToast
        ? [{ label: t('cards.create.success.view'), to: `/cards/${card.key}`, color: 'neutral', variant: 'outline' }]
        : undefined
    })
    close()
    emit('created', card)
  } catch {
    error.value = t('cards.create.error')
  } finally {
    pending.value = false
  }
}
</script>

<template>
  <UModal
    :open="open"
    :title="$t('cards.create.title')"
    :description="$t('cards.create.description')"
    :dismissible="!pending"
    :close="{ disabled: pending }"
    scrollable
    :ui="{ content: 'sm:max-w-4xl' }"
    @update:open="setOpen"
    @close:prevent="requestClose"
  >
    <template #body>
      <UForm
        ref="form"
        :schema="schema"
        :state="state"
        :disabled="pending"
        class="space-y-5"
        @submit="createCard"
        @keydown.ctrl.enter.prevent="submitWithShortcut"
        @keydown.meta.enter.prevent="submitWithShortcut"
      >
        <UFormField
          :label="$t('cards.create.cardTitle')"
          name="title"
          required
        >
          <UInput
            v-model="state.title"
            autofocus
            class="w-full"
          />
        </UFormField>

        <div class="flex flex-wrap gap-5">
          <UFormField :label="$t('cards.type.label')">
            <CardTypePicker
              v-model="state.cardTypeId"
              :project-id="props.projectId"
              :disabled="pending"
            />
          </UFormField>

          <UFormField :label="$t('cards.priority.label')">
            <CardPriorityPicker
              v-model="state.priority"
              :disabled="pending"
            />
          </UFormField>
          <UFormField :label="$t('cards.due.label')">
            <CardDuePicker
              v-model="state.dueDate"
              :disabled="pending"
            />
          </UFormField>
          <UFormField :label="$t('cards.estimate.label')">
            <CardEstimatePicker
              ref="estimatePicker"
              v-model="state.estimate"
              :disabled="pending"
            />
          </UFormField>
        </div>

        <UFormField
          v-if="showEpic"
          name="epicKey"
          :label="$t('projects.epics.epic')"
          :required="type?.parentRequired"
          :error="epicMissing && $t('cards.create.epicRequired')"
        >
          <USelectMenu
            v-model="state.epicKey"
            :items="epicItems"
            value-key="value"
            :placeholder="$t('projects.epics.none')"
            class="w-full"
            data-create-epic
          />
        </UFormField>

        <UFormField name="description">
          <template #label>
            <span id="card-description-label">
              {{ $t('cards.create.cardDescription') }}
            </span>
          </template>

          <CardDescriptionEditor
            v-model="state.description"
            :disabled="pending"
            :placeholder="$t('cards.create.descriptionPlaceholder')"
            :label="$t('cards.create.cardDescription')"
            :project-id="props.projectId"
          />
        </UFormField>

        <UAlert
          v-if="error"
          color="error"
          :description="error"
          role="alert"
        />

        <div class="flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p class="text-xs text-muted">
            <span class="sr-only">{{ $t('cards.create.shortcut.label') }}</span>
            <span
              aria-hidden="true"
              class="flex items-center gap-1"
            >
              <UKbd
                value="meta"
                size="sm"
              />
              <span>+</span>
              <UKbd
                value="enter"
                size="sm"
              />
              <span>{{ $t('cards.create.shortcut.action') }}</span>
            </span>
          </p>

          <div class="flex justify-end gap-2">
            <UButton
              color="neutral"
              variant="ghost"
              :disabled="pending"
              @click="requestClose"
            >
              {{ $t('cards.create.cancel') }}
            </UButton>
            <UButton
              type="submit"
              :loading="pending"
              icon="i-tabler-plus"
            >
              {{ $t('cards.create.submit') }}
            </UButton>
          </div>
        </div>
      </UForm>
    </template>
  </UModal>

  <UModal
    :open="discardOpen"
    :title="$t('cards.create.discard.title')"
    :description="$t('cards.create.discard.description')"
    @update:open="discardOpen = $event"
  >
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton
          color="neutral"
          variant="ghost"
          @click="discardOpen = false"
        >
          {{ $t('cards.create.discard.keepEditing') }}
        </UButton>
        <UButton
          color="error"
          @click="discard"
        >
          {{ $t('cards.create.discard.confirm') }}
        </UButton>
      </div>
    </template>
  </UModal>
</template>
