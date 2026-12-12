<script setup lang="ts">
import type {
  EditorCustomHandlers,
  EditorToolbarItem,
  Form,
  FormSubmitEvent
} from '@nuxt/ui'
import { TableKit } from '@tiptap/extension-table'
import { z } from 'zod'

import type { CardResponse } from '#shared/contracts/card'

const props = defineProps<{
  projectId: string
  // The success toast links to the new card (for pages where it is not already on screen).
  linkToast?: boolean
}>()
const open = defineModel<boolean>('open', { default: false })
const emit = defineEmits<{
  created: [card: CardResponse]
}>()

const { t } = useI18n()
const toast = useToast()

const schema = z.object({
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
  title: '',
  description: ''
})

const form = useTemplateRef<Form<typeof schema>>('form')
const discardOpen = ref(false)
const pending = ref(false)
const error = ref('')
const dirty = computed(() => state.title.length > 0 || state.description.length > 0)

const editorExtensions = [TableKit]

const tableHandlers = {
  insertTable: {
    canExecute: editor => !editor.isActive('table')
      && editor.can().insertTable({ rows: 3, cols: 3, withHeaderRow: true }),
    execute: editor => editor.chain().focus().insertTable({
      rows: 3,
      cols: 3,
      withHeaderRow: true
    }),
    isActive: () => false
  },
  addTableRow: {
    canExecute: editor => editor.isActive('table') && editor.can().addRowAfter(),
    execute: editor => editor.chain().focus().addRowAfter(),
    isActive: () => false
  },
  addTableColumn: {
    canExecute: editor => editor.isActive('table') && editor.can().addColumnAfter(),
    execute: editor => editor.chain().focus().addColumnAfter(),
    isActive: () => false
  },
  deleteTableRow: {
    canExecute: editor => editor.isActive('table') && editor.can().deleteRow(),
    execute: editor => editor.chain().focus().deleteRow(),
    isActive: () => false
  },
  deleteTableColumn: {
    canExecute: editor => editor.isActive('table') && editor.can().deleteColumn(),
    execute: editor => editor.chain().focus().deleteColumn(),
    isActive: () => false
  },
  deleteTable: {
    canExecute: editor => editor.isActive('table') && editor.can().deleteTable(),
    execute: editor => editor.chain().focus().deleteTable(),
    isActive: editor => editor.isActive('table')
  }
} satisfies EditorCustomHandlers

const toolbarItems = [[
  {
    kind: 'undo',
    icon: 'i-tabler-arrow-back-up',
    tooltip: { text: t('cards.create.editor.undo') }
  },
  {
    kind: 'redo',
    icon: 'i-tabler-arrow-forward-up',
    tooltip: { text: t('cards.create.editor.redo') }
  }
], [
  {
    icon: 'i-tabler-heading',
    tooltip: { text: t('cards.create.editor.headings') },
    items: [
      {
        kind: 'heading',
        level: 1,
        icon: 'i-tabler-h-1',
        label: t('cards.create.editor.heading', { level: 1 })
      },
      {
        kind: 'heading',
        level: 2,
        icon: 'i-tabler-h-2',
        label: t('cards.create.editor.heading', { level: 2 })
      },
      {
        kind: 'heading',
        level: 3,
        icon: 'i-tabler-h-3',
        label: t('cards.create.editor.heading', { level: 3 })
      },
      {
        kind: 'heading',
        level: 4,
        icon: 'i-tabler-h-4',
        label: t('cards.create.editor.heading', { level: 4 })
      }
    ]
  },
  {
    icon: 'i-tabler-list',
    tooltip: { text: t('cards.create.editor.lists') },
    items: [
      {
        kind: 'bulletList',
        icon: 'i-tabler-list',
        label: t('cards.create.editor.bulletList')
      },
      {
        kind: 'orderedList',
        icon: 'i-tabler-list-numbers',
        label: t('cards.create.editor.orderedList')
      }
    ]
  },
  {
    kind: 'blockquote',
    icon: 'i-tabler-blockquote',
    tooltip: { text: t('cards.create.editor.blockquote') }
  },
  {
    kind: 'codeBlock',
    icon: 'i-tabler-code',
    tooltip: { text: t('cards.create.editor.codeBlock') }
  }
], [
  {
    kind: 'mark',
    mark: 'bold',
    icon: 'i-tabler-bold',
    tooltip: { text: t('cards.create.editor.bold') }
  },
  {
    kind: 'mark',
    mark: 'italic',
    icon: 'i-tabler-italic',
    tooltip: { text: t('cards.create.editor.italic') }
  },
  {
    kind: 'mark',
    mark: 'code',
    icon: 'i-tabler-code-dots',
    tooltip: { text: t('cards.create.editor.inlineCode') }
  },
  {
    kind: 'link',
    icon: 'i-tabler-link',
    tooltip: { text: t('cards.create.editor.link') }
  }
], [
  {
    icon: 'i-tabler-table',
    tooltip: { text: t('cards.create.editor.table') },
    items: [
      {
        kind: 'insertTable',
        icon: 'i-tabler-table-plus',
        label: t('cards.create.editor.insertTable')
      },
      {
        kind: 'addTableRow',
        icon: 'i-tabler-row-insert-bottom',
        label: t('cards.create.editor.addTableRow')
      },
      {
        kind: 'addTableColumn',
        icon: 'i-tabler-column-insert-right',
        label: t('cards.create.editor.addTableColumn')
      },
      {
        kind: 'deleteTableRow',
        icon: 'i-tabler-row-remove',
        label: t('cards.create.editor.deleteTableRow')
      },
      {
        kind: 'deleteTableColumn',
        icon: 'i-tabler-column-remove',
        label: t('cards.create.editor.deleteTableColumn')
      },
      {
        kind: 'deleteTable',
        icon: 'i-tabler-table-off',
        label: t('cards.create.editor.deleteTable')
      }
    ]
  }
]] satisfies EditorToolbarItem<typeof tableHandlers>[][]

function resetForm() {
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

async function createCard(event: FormSubmitEvent<Schema>) {
  pending.value = true
  error.value = ''

  try {
    const card = await $fetch<CardResponse>(
      `/api/v1/projects/${props.projectId}/cards`,
      {
        method: 'POST',
        body: {
          ...event.data,
          backlogSection: 'inbox'
        }
      }
    )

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

        <UFormField name="description">
          <template #label>
            <span id="card-description-label">
              {{ $t('cards.create.cardDescription') }}
            </span>
          </template>

          <div class="overflow-hidden rounded-md border border-default">
            <UEditor
              v-slot="{ editor }"
              v-model="state.description"
              content-type="markdown"
              :extensions="editorExtensions"
              :handlers="tableHandlers"
              :image="false"
              :mention="false"
              :editable="!pending"
              :placeholder="$t('cards.create.descriptionPlaceholder')"
              :aria-labelledby="'card-description-label'"
              :ui="{
                content: 'min-h-48 p-3 [&_table]:w-full [&_table]:border-collapse [&_th]:border [&_th]:border-default [&_th]:bg-elevated [&_th]:p-2 [&_td]:border [&_td]:border-default [&_td]:p-2'
              }"
            >
              <UEditorToolbar
                :editor="editor"
                :items="toolbarItems"
                class="overflow-x-auto border-b border-default p-1"
              />
            </UEditor>
          </div>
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
