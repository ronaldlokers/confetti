<script setup lang="ts">
import type { EditorCustomHandlers, EditorToolbarItem } from '@nuxt/ui'
import { TableKit } from '@tiptap/extension-table'

const props = withDefaults(defineProps<{
  modelValue: string
  disabled?: boolean
  placeholder?: string
  /** Accessible name of the editable area. */
  label?: string
  autofocus?: boolean
  /** Shorter editing area without its own border, for inside a comment box. */
  compact?: boolean
  /** Id of the validation message; marks the editable area invalid. */
  errorId?: string
  /** Project whose cards `#` and the Link button offer, and whose people `@` offers. */
  projectId?: string
  /** The card being edited, left out of the link picker. */
  cardKey?: string
}>(), {
  disabled: false,
  placeholder: '',
  label: undefined,
  autofocus: false,
  compact: false,
  errorId: undefined,
  projectId: undefined,
  cardKey: undefined
})
const emit = defineEmits<{ 'update:modelValue': [value: string] }>()
const { t } = useI18n()

const people = useProjectPeople(() => props.projectId)
onMounted(() => props.modelValue.includes('](/people/') && people.load())
const editorExtensions = [TableKit, EditorEmoji, EditorMention.configure({ person: people.person, gone: t('cards.mentions.gone') })]
// ProseMirror owns the editable element's attributes, so they go through the editor, not the DOM.
const linkPopover = useTemplateRef('linkPopover')
const emojiPopover = useTemplateRef('emojiPopover')
const mentionPopover = useTemplateRef('mentionPopover')
// The picker opened by typing `#` or `@`.
const typedPicker = computed(() => [linkPopover.value?.fromTrigger ? linkPopover.value : undefined, mentionPopover.value].find(picker => picker?.open))
const attributes = computed(() => ({
  ...props.label
    ? {
        'aria-label': props.label,
        'role': 'textbox',
        'aria-multiline': 'true',
        ...props.errorId ? { 'aria-invalid': 'true', 'aria-describedby': props.errorId } : {}
      }
    : {},
  // While `#` or `@` has a picker open, the editor keeps focus and points at the active match.
  ...typedPicker.value
    ? {
        'aria-autocomplete': 'list',
        'aria-expanded': 'true',
        'aria-controls': typedPicker.value.listboxId,
        ...typedPicker.value.activeId ? { 'aria-activedescendant': typedPicker.value.activeId } : {}
      }
    : {}
}))
const editorRef = useTemplateRef('editorRef')
// Esc closes an open `#` or `@` picker before a host's own Esc (cancelling a comment edit) sees it.
function closeTypedPicker(event: KeyboardEvent) {
  if (event.key !== 'Escape' || !typedPicker.value) return
  event.preventDefault()
  event.stopImmediatePropagation()
  typedPicker.value.close()
}
watchEffect(() => {
  // UEditor sets class attributes itself; keep them.
  const editor = editorRef.value?.editor
  if (!editor || editor.isDestroyed) return
  const current = editor.options.editorProps.attributes
  const base = typeof current === 'object' ? Object.fromEntries(Object.entries(current).filter(([name]) => !name.startsWith('aria-') && name !== 'role')) : {}
  editor.setOptions({ editorProps: { ...editor.options.editorProps, attributes: { ...base, ...attributes.value } } })
})
// Links to cards show as the chips the saved text shows.
const references = useCardReferences()
const labels = useCardLinkLabels()
watch(() => editorRef.value?.editor, (editor, _, onCleanup) => {
  if (!editor || editor.isDestroyed) return
  editor.registerPlugin(cardRefsPlugin({
    reference: references.get,
    load: references.load,
    labels: labels.value
  }))
  onCleanup(() => editor.isDestroyed || editor.unregisterPlugin(cardRefsKey))
}, { immediate: true })
const customHandlers = {
  // Off inside code, where a link or a mention is only text.
  linkPicker: {
    canExecute: editor => !inCode(editor),
    execute: (editor) => {
      linkPopover.value?.openFromToolbar()
      return editor.chain()
    },
    isActive: () => false
  },
  mentionPicker: {
    canExecute: editor => !inCode(editor),
    execute: (editor) => {
      mentionPopover.value?.openFromToolbar()
      return editor.chain()
    },
    isActive: () => false
  },
  insertTable: {
    canExecute: editor => !editor.isActive('table')
      && editor.can().insertTable({ rows: 3, cols: 3, withHeaderRow: true }),
    execute: editor => editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }),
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
    items: [1, 2, 3, 4].map(level => ({
      kind: 'heading' as const,
      level,
      icon: `i-tabler-h-${level}`,
      label: t('cards.create.editor.heading', { level })
    }))
  },
  {
    icon: 'i-tabler-list',
    tooltip: { text: t('cards.create.editor.lists') },
    items: [
      {
        kind: 'bulletList' as const,
        icon: 'i-tabler-list',
        label: t('cards.create.editor.bulletList')
      },
      {
        kind: 'orderedList' as const,
        icon: 'i-tabler-list-numbers',
        label: t('cards.create.editor.orderedList')
      }
    ]
  },
  {
    kind: 'blockquote' as const,
    icon: 'i-tabler-blockquote',
    tooltip: { text: t('cards.create.editor.blockquote') }
  },
  {
    kind: 'codeBlock' as const,
    icon: 'i-tabler-code',
    tooltip: { text: t('cards.create.editor.codeBlock') }
  }
], [
  {
    kind: 'mark' as const,
    mark: 'bold' as const,
    icon: 'i-tabler-bold',
    tooltip: { text: t('cards.create.editor.bold') }
  },
  {
    kind: 'mark' as const,
    mark: 'italic' as const,
    icon: 'i-tabler-italic',
    tooltip: { text: t('cards.create.editor.italic') }
  },
  {
    kind: 'mark' as const,
    mark: 'code' as const,
    icon: 'i-tabler-code-dots',
    tooltip: { text: t('cards.create.editor.inlineCode') }
  },
  {
    'kind': 'linkPicker' as const,
    'icon': 'i-tabler-link',
    'tooltip': { text: t('cards.create.editor.link') },
    'aria-label': t('cards.create.editor.link')
  },
  ...props.projectId
    ? [{
        'kind': 'mentionPicker' as const,
        'icon': 'i-tabler-at',
        'tooltip': { text: t('cards.mentions.mention') },
        'aria-label': t('cards.mentions.mention')
      }]
    : [],
  {
    'icon': 'i-tabler-mood-smile',
    'tooltip': { text: t('cards.create.editor.emoji') },
    'aria-label': t('cards.create.editor.emoji'),
    'onClick': () => emojiPopover.value?.openFromToolbar()
  }
], [
  {
    icon: 'i-tabler-table',
    tooltip: { text: t('cards.create.editor.table') },
    items: [
      { kind: 'insertTable', icon: 'i-tabler-table-plus', label: t('cards.create.editor.insertTable') },
      { kind: 'addTableRow', icon: 'i-tabler-row-insert-bottom', label: t('cards.create.editor.addTableRow') },
      { kind: 'addTableColumn', icon: 'i-tabler-column-insert-right', label: t('cards.create.editor.addTableColumn') },
      { kind: 'deleteTableRow', icon: 'i-tabler-row-remove', label: t('cards.create.editor.deleteTableRow') },
      { kind: 'deleteTableColumn', icon: 'i-tabler-column-remove', label: t('cards.create.editor.deleteTableColumn') },
      { kind: 'deleteTable', icon: 'i-tabler-table-off', label: t('cards.create.editor.deleteTable') }
    ]
  }
]] satisfies EditorToolbarItem<typeof customHandlers>[][]
</script>

<template>
  <div
    :class="!props.compact && 'overflow-hidden rounded-md border border-default'"
    @keydown.capture="closeTypedPicker"
  >
    <UEditor
      ref="editorRef"
      :model-value="props.modelValue"
      content-type="markdown"
      :extensions="editorExtensions"
      :handlers="customHandlers"
      :image="false"
      :mention="false"
      :editable="!props.disabled"
      :placeholder="props.placeholder"
      :autofocus="props.autofocus"
      :ui="{
        content: (props.compact ? 'min-h-24' : 'min-h-48') + ' !px-2 py-3 [&_table]:w-full [&_table]:border-collapse [&_th]:border [&_th]:border-default [&_th]:bg-elevated [&_th]:p-2 [&_td]:border [&_td]:border-default [&_td]:p-2'
      }"
      @update:model-value="emit('update:modelValue', $event)"
    >
      <template #default="{ editor }">
        <UEditorToolbar
          :editor="editor"
          :items="toolbarItems"
          class="overflow-x-auto border-b border-default p-1"
        />
        <!-- Card links draw their type icons with these icons' CSS. -->
        <span class="hidden"><UIcon
          v-for="icon in CARD_TYPE_ICONS"
          :key="icon"
          :name="icon"
        /></span>
        <CardLinkPopover
          ref="linkPopover"
          :editor="editor"
          :project-id="props.projectId"
          :card-key="props.cardKey"
        />
        <CardMentionPopover
          ref="mentionPopover"
          :editor="editor"
          :project-id="props.projectId"
        />
        <CardEmojiPopover
          ref="emojiPopover"
          :editor="editor"
        />
        <UEditorEmojiMenu
          :editor="editor"
          :items="EDITOR_EMOJIS"
          :filter-fields="['shortcodes', 'tags']"
        />
      </template>
    </UEditor>
  </div>
</template>

<style src="./card-ref.css" />
