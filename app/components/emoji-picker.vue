<script setup lang="ts">
import { EMOJI_GROUPS, QUICK_REACTIONS } from '#shared/constants/emoji'

// Quick reactions on top, then search, category tabs and an ARIA grid. Focus stays in the search field, which owns
// the active cell: arrows move, Enter picks; the popover around it handles Esc.
const emit = defineEmits<{ pick: [emoji: string] }>()

const COLUMNS = 8
const TAB_ICONS: Record<string, string> = {
  smileys_emotion: '😀', people_body: '👋', animals_nature: '🌿', food_drink: '🍕',
  activities: '⚽', travel_places: '✈️', objects: '💡', symbols: '💯'
}
const ALL = EMOJI_GROUPS.flatMap(group => group.emojis)
const NAMES = new Map(ALL.map(entry => [entry.emoji, entry.name]))

const id = useId()
const query = ref('')
const groupSlug = ref(EMOJI_GROUPS[0]!.slug)
const active = ref(0)
const input = useTemplateRef('input')

const searching = computed(() => !!query.value.trim())
const emojis = computed(() => {
  const term = query.value.trim().toLowerCase()
  return term
    ? ALL.filter(entry => entry.name.includes(term))
    : EMOJI_GROUPS.find(group => group.slug === groupSlug.value)!.emojis
})
const rows = computed(() => Array.from({ length: Math.ceil(emojis.value.length / COLUMNS) }, (_, row) =>
  emojis.value.slice(row * COLUMNS, row * COLUMNS + COLUMNS)))
const activeId = computed(() => emojis.value.length ? `${id}-cell-${active.value}` : undefined)

watch(emojis, () => {
  active.value = 0
})
onMounted(() => input.value?.focus())

function selectGroup(slug: string) {
  groupSlug.value = slug
  query.value = ''
  input.value?.focus()
}

const MOVES: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -COLUMNS, ArrowDown: COLUMNS }

function keydown(event: KeyboardEvent) {
  const move = MOVES[event.key]
  if (move !== undefined) {
    event.preventDefault()
    const next = active.value + move
    if (next >= 0 && next < emojis.value.length) active.value = next
    nextTick(() => activeId.value && document.getElementById(activeId.value)?.scrollIntoView({ block: 'nearest' }))
  } else if (event.key === 'Enter') {
    event.preventDefault()
    const entry = emojis.value[active.value]
    if (entry) emit('pick', entry.emoji)
  }
}
</script>

<template>
  <div
    class="flex flex-col gap-2"
    data-emoji-picker
  >
    <span
      :id="`${id}-quick`"
      class="text-[11px] font-semibold tracking-[0.06em] text-dimmed uppercase"
    >{{ $t('emojiPicker.quick') }}</span>
    <div
      role="group"
      :aria-labelledby="`${id}-quick`"
      class="flex justify-between"
    >
      <button
        v-for="emoji in QUICK_REACTIONS"
        :key="emoji"
        type="button"
        class="grid size-8 cursor-pointer place-items-center rounded-lg text-lg/none hover:bg-tint focus-visible:outline-2 focus-visible:outline-primary"
        :aria-label="NAMES.get(emoji)"
        :data-quick-reaction="emoji"
        @click="emit('pick', emoji)"
      >
        {{ emoji }}
      </button>
    </div>
    <input
      ref="input"
      v-model="query"
      type="search"
      class="h-8 w-full rounded-md border border-default bg-default px-2 text-[13px] text-highlighted outline-none focus:border-primary focus:ring-3 focus:ring-tint"
      :placeholder="$t('emojiPicker.search')"
      :aria-label="$t('emojiPicker.search')"
      :aria-controls="`${id}-grid`"
      :aria-activedescendant="activeId"
      data-emoji-search
      @keydown="keydown"
    >
    <div
      v-show="!searching"
      role="tablist"
      :aria-label="$t('emojiPicker.categories')"
      class="flex justify-between border-b border-default pb-1.5"
    >
      <button
        v-for="group in EMOJI_GROUPS"
        :key="group.slug"
        type="button"
        role="tab"
        class="grid h-7 w-8 cursor-pointer place-items-center rounded-lg text-[15px]/none opacity-65 aria-selected:bg-accented aria-selected:opacity-100 aria-selected:shadow-[inset_0_-2px_0_var(--ui-primary)] focus-visible:outline-2 focus-visible:outline-primary"
        :aria-selected="group.slug === groupSlug"
        :aria-label="$t(`emojiPicker.group.${group.slug}`)"
        @click="selectGroup(group.slug)"
      >
        {{ TAB_ICONS[group.slug] }}
      </button>
    </div>
    <span
      :id="`${id}-caption`"
      class="text-[11px] font-semibold tracking-[0.06em] text-dimmed uppercase"
    >{{ searching ? $t('emojiPicker.results') : $t(`emojiPicker.group.${groupSlug}`) }}</span>
    <div
      v-if="emojis.length"
      :id="`${id}-grid`"
      role="grid"
      :aria-labelledby="`${id}-caption`"
      class="grid max-h-34 grid-cols-[repeat(8,32px)] justify-between gap-0.5 overflow-y-auto [scrollbar-width:thin]"
    >
      <div
        v-for="(row, rowIndex) in rows"
        :key="rowIndex"
        role="row"
        class="contents"
      >
        <span
          v-for="(entry, column) in row"
          :id="`${id}-cell-${rowIndex * COLUMNS + column}`"
          :key="entry.emoji"
          role="gridcell"
          class="grid size-8 cursor-pointer place-items-center rounded-lg text-lg/none hover:bg-tint aria-selected:bg-tint"
          :aria-selected="rowIndex * COLUMNS + column === active"
          :aria-label="entry.name"
          :data-emoji="entry.emoji"
          @click="emit('pick', entry.emoji)"
        >{{ entry.emoji }}</span>
      </div>
    </div>
    <p
      v-else
      class="py-4 text-center text-[13px] text-dimmed"
    >
      {{ $t('emojiPicker.empty') }}
    </p>
    <div
      class="flex flex-wrap gap-3 border-t border-default pt-2 text-[11px] text-dimmed"
      aria-hidden="true"
    >
      <span><UKbd value="←" /> <UKbd value="↑" /> <UKbd value="↓" /> <UKbd value="→" /> {{ $t('emojiPicker.move') }}</span>
      <span><UKbd value="enter" /> {{ $t('emojiPicker.pick') }}</span>
      <span><UKbd value="escape" /> {{ $t('emojiPicker.close') }}</span>
    </div>
  </div>
</template>
