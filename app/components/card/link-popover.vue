<script setup lang="ts">
import Suggestion, { SuggestionPluginKey, type SuggestionKeyDownProps, type SuggestionProps } from '@tiptap/suggestion'

import type { CardType } from '#shared/constants/card'
import type { CardReference } from '#shared/contracts/card'

type Editor = SuggestionProps['editor']
type Range = SuggestionProps['range']

const props = defineProps<{
  editor?: Editor
  /** Project whose cards the picker searches. Without it, only web links. */
  projectId?: string
  /** The card being edited, left out of the matches. */
  cardKey?: string
}>()

const TYPE_ICONS: Record<CardType, string> = {
  epic: 'i-tabler-stack-2',
  issue: 'i-tabler-circle-dot',
  task: 'i-tabler-square-check'
}

const id = useId()
const listboxId = `${id}-targets`
const open = ref(false)
/** Opened by typing `#`: focus stays in the editor, which owns the active option. */
const fromTrigger = ref(false)
/** The `#query` text, replaced by the link. */
const range = ref<Range>()
/** The cursor was in a link: the popover updates or removes it. */
const editing = ref(false)
const query = ref('')
const text = ref('')
const active = ref(0)
const cards = ref<CardReference[]>([])
const anchor = shallowRef<{ getBoundingClientRect: () => DOMRect }>()
const searchInput = useTemplateRef('searchInput')
const textInput = useTemplateRef('textInput')

const url = computed(() => {
  const value = query.value.trim()
  if (/^(?:https?:\/\/|mailto:)\S+$/i.test(value)) return value
  if (/^www\.\S+\.\S+$/i.test(value)) return `https://${value}`
  return undefined
})
const options = computed(() => url.value
  ? [{ href: url.value, card: undefined }]
  : cards.value.map(card => ({ href: `/cards/${card.key}`, card })))
const activeId = computed(() => options.value.length ? `${id}-option-${active.value}` : undefined)

// The newest search wins; a short pause keeps typing from sending a request per key.
let search = 0
watch([open, query], ([isOpen, value], _, onCleanup) => {
  if (!isOpen || url.value || !props.projectId) {
    cards.value = []
    return
  }
  const current = ++search
  const timer = setTimeout(async () => {
    try {
      const found = await $fetch<CardReference[]>(`/api/v1/projects/${props.projectId}/cards/search`, {
        query: { q: value, ...props.cardKey ? { exclude: props.cardKey } : {} }
      })
      if (current !== search) return
      cards.value = found
      active.value = 0
    } catch {
      if (current === search) cards.value = []
    }
  }, 120)
  onCleanup(() => clearTimeout(timer))
})
watch(url, () => {
  active.value = 0
})

function highlight(title: string) {
  const term = query.value.trim()
  const at = term ? title.toLowerCase().indexOf(term.toLowerCase()) : -1
  return at < 0 ? [title, '', ''] : [title.slice(0, at), title.slice(at, at + term.length), title.slice(at + term.length)]
}

function caret(editor: Editor, position: number) {
  return {
    getBoundingClientRect: () => {
      const coords = editor.view.coordsAtPos(position)
      return new DOMRect(coords.left, coords.top, 0, coords.bottom - coords.top)
    }
  }
}

function close() {
  if (!open.value) return
  open.value = false
  range.value = undefined
  if (!fromTrigger.value) props.editor?.commands.focus()
}

/** The toolbar's Link button: insert a link, or edit the one at the cursor. */
function openFromToolbar() {
  const editor = props.editor
  if (!editor) return
  editing.value = editor.isActive('link')
  if (editing.value) editor.commands.extendMarkRange('link')
  const { from, to } = editor.state.selection
  const selected = editor.state.doc.textBetween(from, to, ' ')
  const href: string = editing.value ? editor.getAttributes('link').href ?? '' : ''
  const target = /^\/cards\/(.+)$/.exec(href)?.[1] ?? href
  query.value = target
  text.value = selected === target ? '' : selected
  fromTrigger.value = false
  range.value = undefined
  active.value = 0
  anchor.value = caret(editor, from)
  open.value = true
  nextTick(() => searchInput.value?.select())
}

function choose(index = active.value) {
  const option = options.value[index]
  const editor = props.editor
  if (!option || !editor) return
  const label = text.value.trim() || option.card?.key || option.href
  const chain = editor.chain().focus()
  if (range.value) chain.deleteRange(range.value)
  else if (!editor.state.selection.empty) chain.deleteSelection()
  // The link mark grows with typing at its end; unset it so the text after the link is plain.
  chain.insertContent({ type: 'text', text: label, marks: [{ type: 'link', attrs: { href: option.href } }] })
    .unsetMark('link')
    .run()
  close()
}

function removeLink() {
  props.editor?.chain().focus().extendMarkRange('link').unsetLink().run()
  close()
}

function scrollToActive() {
  nextTick(() => activeId.value && document.getElementById(activeId.value)?.scrollIntoView({ block: 'nearest' }))
}

/** ↑↓ move, ↵ picks, Esc closes, Tab from the editor goes to the link text. True when the key was handled. */
function keydown(event: KeyboardEvent) {
  const count = options.value.length
  if (event.key === 'Tab' && !event.shiftKey && fromTrigger.value) {
    textInput.value?.focus()
    return true
  }
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    if (count) active.value = (active.value + (event.key === 'ArrowDown' ? 1 : count - 1)) % count
    scrollToActive()
    return true
  }
  if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey) {
    if (!count) return !fromTrigger.value
    choose()
    return true
  }
  if (event.key === 'Escape') {
    close()
    return true
  }
  return false
}

function onFieldKeydown(event: KeyboardEvent) {
  if (event.key === 'Tab' && fromTrigger.value) {
    // Shift+Tab from the link text goes back to the `#query` in the editor.
    if (event.shiftKey) {
      event.preventDefault()
      props.editor?.commands.focus()
    }
    return
  }
  if (keydown(event)) {
    event.preventDefault()
    event.stopPropagation()
    // Esc from the link text: the `#query` stays, and so does the cursor after it.
    if (fromTrigger.value && !open.value) props.editor?.commands.focus()
  }
}

const suggestion = {
  onStart(suggestionProps: SuggestionProps) {
    fromTrigger.value = true
    editing.value = false
    text.value = ''
    range.value = suggestionProps.range
    query.value = suggestionProps.query
    active.value = 0
    anchor.value = { getBoundingClientRect: () => suggestionProps.clientRect?.() ?? new DOMRect() }
    open.value = true
  },
  onUpdate(suggestionProps: SuggestionProps) {
    range.value = suggestionProps.range
    query.value = suggestionProps.query
  },
  onExit() {
    if (fromTrigger.value) close()
  },
  onKeyDown({ event }: SuggestionKeyDownProps) {
    return open.value && keydown(event)
  }
}

// `#` opens the picker, when there is a project to search. Registered once the editor exists, like Nuxt UI's menus.
onMounted(async () => {
  await nextTick()
  const editor = props.editor
  if (!editor || editor.isDestroyed || !props.projectId) return
  editor.registerPlugin(Suggestion({
    editor,
    char: '#',
    // A space typed at the end of a paragraph can arrive as a non-breaking one.
    allowedPrefixes: [' ', '\u00A0'],
    items: () => [],
    render: () => suggestion
  }), (plugin, plugins) => [plugin, ...plugins]) // First, so ↵ picks a match before the keymaps split the paragraph.
})
onBeforeUnmount(() => {
  if (props.editor && !props.editor.isDestroyed) props.editor.unregisterPlugin(SuggestionPluginKey)
})

defineExpose({ open, fromTrigger, listboxId, activeId, openFromToolbar, close, suggestion })
</script>

<template>
  <UPopover
    :open="open"
    :reference="anchor"
    :content="{
      side: 'bottom',
      align: 'start',
      sideOffset: 6,
      onOpenAutoFocus: (event: Event) => event.preventDefault(),
      onCloseAutoFocus: (event: Event) => event.preventDefault()
    }"
    :ui="{ content: 'w-[440px] max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl p-0' }"
    @update:open="value => !value && close()"
  >
    <template #content>
      <div
        role="dialog"
        :aria-label="editing ? $t('cards.links.edit') : $t('cards.links.insert')"
        data-link-popover
      >
        <div class="grid grid-cols-[1.4fr_1fr] gap-2 px-2.5 pt-2.5 pb-1.5">
          <label class="flex min-w-0 flex-col gap-1 text-[11px] font-medium text-dimmed">
            {{ $t('cards.links.search') }}
            <input
              ref="searchInput"
              v-model="query"
              type="search"
              role="combobox"
              aria-autocomplete="list"
              aria-expanded="true"
              :aria-controls="listboxId"
              :aria-activedescendant="activeId"
              class="h-8 w-full rounded-md border border-default bg-default px-2 text-[13px] text-default outline-none focus:border-primary"
              data-link-search
              @keydown="onFieldKeydown"
            >
          </label>
          <label class="flex min-w-0 flex-col gap-1 text-[11px] font-medium text-dimmed">
            {{ $t('cards.links.text') }}
            <input
              ref="textInput"
              v-model="text"
              type="text"
              :placeholder="$t('cards.links.optional')"
              class="h-8 w-full rounded-md border border-default bg-default px-2 text-[13px] text-default outline-none focus:border-primary"
              data-link-text
              @keydown="onFieldKeydown"
            >
          </label>
        </div>
        <div class="flex justify-between px-3.5 pt-1 text-[11px] font-semibold tracking-wider text-dimmed uppercase">
          <span>{{ url ? $t('cards.links.webLink') : $t('cards.links.cards') }}</span>
          <span
            v-if="!url"
            class="font-medium tracking-normal normal-case"
            aria-live="polite"
          >{{ $t('cards.links.matches', cards.length) }}</span>
        </div>
        <ul
          :id="listboxId"
          role="listbox"
          :aria-label="$t('cards.links.results')"
          class="flex max-h-[252px] flex-col gap-0.5 overflow-y-auto p-1.5"
        >
          <li
            v-for="(option, index) in options"
            :id="`${id}-option-${index}`"
            :key="option.href"
            role="option"
            :aria-selected="index === active"
            class="grid h-9 flex-none cursor-pointer items-center gap-2 rounded-lg px-2 text-[13px] text-default"
            :class="[
              option.card ? 'grid-cols-[52px_56px_minmax(0,1fr)_auto]' : 'grid-cols-[14px_minmax(0,1fr)]',
              index === active && 'bg-primary/10'
            ]"
            data-link-option
            @mousedown.prevent="choose(index)"
            @mousemove="active = index"
          >
            <template v-if="option.card">
              <CardKey :card-key="option.card.key" />
              <span class="flex items-center gap-1 text-[11px] text-dimmed">
                <UIcon
                  :name="TYPE_ICONS[option.card.type]"
                  class="size-3 flex-none"
                />
                {{ $t(`cards.detail.type.${option.card.type}`) }}
              </span>
              <span class="truncate">{{ highlight(option.card.title)[0] }}<mark class="bg-transparent font-bold text-inherit underline underline-offset-2">{{ highlight(option.card.title)[1] }}</mark>{{ highlight(option.card.title)[2] }}</span>
              <span
                class="inline-flex h-5 items-center rounded-full px-2 text-xs font-medium whitespace-nowrap"
                :class="STATUS_PILL[option.card.status]"
              >{{ $t(`cards.detail.status.${option.card.status}`) }}</span>
            </template>
            <template v-else>
              <UIcon
                name="i-tabler-external-link"
                class="size-3.5 text-primary"
              />
              <i18n-t
                keypath="cards.links.linkTo"
                tag="span"
                class="truncate"
                scope="global"
              >
                <template #url>
                  <b class="font-semibold">{{ option.href }}</b>
                </template>
              </i18n-t>
            </template>
          </li>
        </ul>
        <div class="flex flex-wrap items-center gap-3 border-t border-default bg-elevated px-3 py-2 text-[11px] text-dimmed">
          <span v-if="!editing"><UKbd value="↑" /> <UKbd value="↓" /> {{ $t('cards.links.move') }}</span>
          <span v-if="fromTrigger"><UKbd value="Tab" /> {{ $t('cards.links.addText') }}</span>
          <span><UKbd value="↵" /> {{ editing ? $t('cards.links.update') : $t('cards.links.pick') }}</span>
          <span><UKbd value="Esc" /> {{ $t('cards.links.close') }}</span>
          <span class="flex-1" />
          <UButton
            v-if="editing"
            color="error"
            variant="ghost"
            size="xs"
            icon="i-tabler-link-off"
            data-link-remove
            @mousedown.prevent
            @click="removeLink"
          >
            {{ $t('cards.links.remove') }}
          </UButton>
        </div>
      </div>
    </template>
  </UPopover>
</template>
