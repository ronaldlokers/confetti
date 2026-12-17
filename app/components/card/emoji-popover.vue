<script setup lang="ts">
import type { Editor } from '@tiptap/core'

// The toolbar's Emoji button: the reactions' picker under the cursor. Picking inserts the Unicode character.
const props = defineProps<{ editor?: Editor }>()

const open = ref(false)
const anchor = shallowRef<{ getBoundingClientRect: () => DOMRect }>()

function openFromToolbar() {
  const editor = props.editor
  if (!editor) return
  const { from } = editor.state.selection
  anchor.value = {
    getBoundingClientRect: () => {
      const coords = editor.view.coordsAtPos(from)
      return new DOMRect(coords.left, coords.top, 0, coords.bottom - coords.top)
    }
  }
  open.value = true
}

function close() {
  if (!open.value) return
  open.value = false
  props.editor?.commands.focus()
}

function pick(emoji: string) {
  open.value = false
  props.editor?.chain().focus().insertContent(emoji).run()
}

defineExpose({ openFromToolbar })
</script>

<template>
  <UPopover
    :open="open"
    :reference="anchor"
    :content="{
      side: 'bottom',
      align: 'start',
      sideOffset: 6,
      collisionPadding: 12,
      onOpenAutoFocus: (event: Event) => event.preventDefault(),
      onCloseAutoFocus: (event: Event) => event.preventDefault()
    }"
    :ui="{ content: 'w-[322px] max-w-[calc(100vw-1.5rem)] p-2.5 bg-elevated rounded-xl shadow-md' }"
    @update:open="value => !value && close()"
  >
    <template #content>
      <div
        role="dialog"
        :aria-label="$t('cards.create.editor.emoji')"
      >
        <LazyEmojiPicker @pick="pick" />
      </div>
    </template>
  </UPopover>
</template>
