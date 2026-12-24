<script setup lang="ts">
import { PluginKey } from '@tiptap/pm/state'
import Suggestion, { type SuggestionKeyDownProps, type SuggestionProps } from '@tiptap/suggestion'

const props = defineProps<{
  editor?: SuggestionProps['editor']
  /** Project whose people the picker lists. */
  projectId?: string
}>()

const id = useId()
const listboxId = `${id}-people`
/** `@` was typed and the picker was not closed since. */
const triggered = ref(false)
/** The `@query` text, replaced by the mention. */
const range = ref<SuggestionProps['range']>()
const query = ref('')
const active = ref(0)
const anchor = shallowRef<{ getBoundingClientRect: () => DOMRect }>()
const people = useProjectPeople(() => props.projectId)

const term = computed(() => query.value.trim().toLowerCase())
const options = computed(() => (people.list() ?? []).filter(person => person.name.toLowerCase().includes(term.value)))
// Names hold spaces, so the query can too. Once it matches nobody, the next word means the `@` is ordinary text.
const open = computed(() => triggered.value && !!people.list() && (options.value.length > 0 || !/\s/.test(query.value)))
const activeId = computed(() => options.value.length ? `${id}-option-${active.value}` : undefined)
watch(options, () => {
  active.value = 0
})

function highlight(name: string) {
  const at = term.value ? name.toLowerCase().indexOf(term.value) : -1
  return at < 0 ? [name, '', ''] : [name.slice(0, at), name.slice(at, at + term.value.length), name.slice(at + term.value.length)]
}

function close() {
  triggered.value = false
}

/** The toolbar's button types the `@`, after a space when the cursor is behind a word. */
function openFromToolbar() {
  const editor = props.editor
  if (!editor) return
  const { to, $to } = editor.state.selection
  const before = $to.parentOffset ? editor.state.doc.textBetween(to - 1, to) : ''
  editor.chain().focus().setTextSelection(to).insertContent(/\S/.test(before) ? ' @' : '@').run()
}

function choose(index = active.value) {
  const person = options.value[index]
  if (!person || !range.value) return
  props.editor?.chain().focus().insertContentAt(range.value, { type: 'mention', attrs: { id: person.id, name: person.name } }).run()
  close()
}

/** The editor takes focus back a frame after a toolbar click. On a slow device the picker is open by then, and must stay. */
function keepOpenInEditor(event: CustomEvent<{ originalEvent: FocusEvent }>) {
  if (props.editor?.view.dom.contains(event.detail.originalEvent.target as Node)) event.preventDefault()
}

/** ↑↓ move, ↵ picks, Esc closes. True when the key was handled. */
function keydown(event: KeyboardEvent) {
  const count = options.value.length
  if (event.key === 'Escape') {
    close()
    return true
  }
  if (!count) return false
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    active.value = (active.value + (event.key === 'ArrowDown' ? 1 : count - 1)) % count
    nextTick(() => document.getElementById(activeId.value!)?.scrollIntoView({ block: 'nearest' }))
    return true
  }
  if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey) {
    choose()
    return true
  }
  return false
}

const pluginKey = new PluginKey('mentionSuggestion')

// Registered once the editor exists, like the `#` picker.
onMounted(async () => {
  await nextTick()
  const editor = props.editor
  if (!editor || editor.isDestroyed || !props.projectId) return
  editor.registerPlugin(Suggestion({
    editor,
    pluginKey,
    char: '@',
    allowSpaces: true,
    // A space typed at the end of a paragraph can arrive as a non-breaking one.
    allowedPrefixes: [' ', '\u00A0'],
    allow: triggerOutsideCode,
    items: () => [],
    render: () => ({
      onStart(suggestion) {
        range.value = suggestion.range
        query.value = suggestion.query
        active.value = 0
        anchor.value = { getBoundingClientRect: () => suggestion.clientRect?.() ?? new DOMRect() }
        triggered.value = true
        void people.load()
      },
      onUpdate(suggestion) {
        range.value = suggestion.range
        query.value = suggestion.query
      },
      onExit: close,
      onKeyDown: ({ event }: SuggestionKeyDownProps) => open.value && keydown(event)
    })
  }), (plugin, plugins) => [plugin, ...plugins]) // First, so ↵ picks a match before the keymaps split the paragraph.
})
onBeforeUnmount(() => {
  if (props.editor && !props.editor.isDestroyed) props.editor.unregisterPlugin(pluginKey)
})

defineExpose({ open, listboxId, activeId, openFromToolbar, close })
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
      onCloseAutoFocus: (event: Event) => event.preventDefault(),
      onFocusOutside: keepOpenInEditor
    }"
    :ui="{ content: 'w-[360px] max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl p-0' }"
    @update:open="value => !value && close()"
  >
    <template #content>
      <div
        role="dialog"
        :aria-label="$t('cards.mentions.mention')"
        data-mention-popover
      >
        <div
          v-if="options.length"
          class="flex justify-between px-3.5 pt-2.5 text-[11px] font-semibold tracking-wider text-dimmed uppercase"
        >
          <span>{{ $t('cards.mentions.members') }}</span>
          <span
            class="font-medium tracking-normal normal-case"
            aria-live="polite"
          >{{ term ? $t('cards.mentions.matches', options.length) : options.length }}</span>
        </div>
        <ul
          v-show="options.length"
          :id="listboxId"
          role="listbox"
          :aria-label="$t('cards.mentions.members')"
          class="flex max-h-[252px] flex-col gap-0.5 overflow-y-auto p-1.5"
        >
          <li
            v-for="(person, index) in options"
            :id="`${id}-option-${index}`"
            :key="person.id"
            role="option"
            :aria-selected="index === active"
            class="flex h-9 flex-none cursor-pointer items-center gap-2 rounded-lg px-2 text-[13px] text-default max-sm:h-11"
            :class="index === active && 'bg-primary/10'"
            data-mention-option
            @mousedown.prevent="choose(index)"
            @mousemove="active = index"
          >
            <CardAssigneeAvatar :person="person" />
            <span class="min-w-0 flex-1 truncate">{{ highlight(person.name)[0] }}<mark class="bg-transparent font-bold text-inherit underline underline-offset-2">{{ highlight(person.name)[1] }}</mark>{{ highlight(person.name)[2] }}<span
              v-if="person.you"
              class="ms-1 text-dimmed"
            >{{ $t('cards.assignees.you') }}</span></span>
            <AgentBadge v-if="person.agent" />
            <span
              v-else
              class="text-xs text-dimmed"
            >{{ $t(`projects.roles.${person.role}`) }}</span>
          </li>
        </ul>
        <div
          v-if="!options.length"
          class="flex gap-2.5 px-3.5 py-3 text-[13px]"
          data-mention-empty
        >
          <UIcon
            name="i-tabler-user-x"
            class="mt-0.5 size-4 flex-none text-dimmed"
          />
          <div class="flex min-w-0 flex-col gap-0.5">
            <span
              class="break-words text-default"
              role="status"
            >{{ $t('cards.mentions.noMatch', { query }) }}</span>
            <span class="text-xs text-muted">{{ $t('cards.mentions.onlyMembers') }}</span>
            <!-- A new tab: following it must not lose the text being written. -->
            <NuxtLink
              v-if="people.list()?.some(person => person.you && person.role === 'owner')"
              :to="`/projects/${props.projectId}/settings?tab=members`"
              target="_blank"
              class="text-xs font-medium text-primary underline underline-offset-2"
            >{{ $t('cards.mentions.invite') }}</NuxtLink>
          </div>
        </div>
        <div class="flex flex-wrap items-center gap-3 border-t border-default bg-elevated px-3 py-2 text-[11px] text-dimmed max-sm:hidden">
          <template v-if="options.length">
            <span><UKbd value="↑" /> <UKbd value="↓" /> {{ $t('cards.links.move') }}</span>
            <span><UKbd value="↵" /> {{ $t('cards.mentions.pick') }}</span>
          </template>
          <span v-else>{{ $t('cards.mentions.keepTyping') }}</span>
          <span><UKbd value="Esc" /> {{ $t('cards.links.close') }}</span>
        </div>
      </div>
    </template>
  </UPopover>
</template>
