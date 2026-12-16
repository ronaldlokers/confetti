<script setup lang="ts">
import type { CommentResponse } from '#shared/contracts/comment'

// Reaction pills under a comment and the Add reaction button. A pill toggles the user's own reaction with its emoji;
// the server answers the whole comment, which goes back to the timeline.
const props = defineProps<{ comment: CommentResponse, cardKey: string, userId?: string }>()
const emit = defineEmits<{ change: [comment: CommentResponse] }>()
const { t, locale } = useI18n()
const toast = useToast()

const MAX_NAMES = 3
const open = ref(false)
const busy = ref(false)

const pills = computed(() => props.comment.reactions.map(({ emoji, users }) => {
  const mine = users.some(user => user.id === props.userId)
  const count = users.length
  const names = users.slice(0, MAX_NAMES).map(user => user.name)
  if (count > MAX_NAMES) names.push(t('cards.reactions.others', count - MAX_NAMES))
  return {
    emoji,
    mine,
    count,
    label: t(mine ? 'cards.reactions.pillMine' : 'cards.reactions.pill', count, { named: { emoji, count } }),
    who: t('cards.reactions.who', { names: new Intl.ListFormat(locale.value, { type: 'conjunction' }).format(names), emoji })
  }
}))

async function toggle(emoji: string, on: boolean) {
  open.value = false
  if (busy.value) return
  busy.value = true
  try {
    const url = `/api/v1/cards/${encodeURIComponent(props.cardKey)}/comments/${props.comment.id}/reactions/${encodeURIComponent(emoji)}`
    emit('change', await $fetch<CommentResponse>(url, { method: on ? 'PUT' : 'DELETE' }))
  } catch {
    toast.add({ title: t('cards.reactions.error'), color: 'error' })
  } finally {
    busy.value = false
  }
}

/** Picking an emoji the user already reacted with keeps it, like clicking someone else's pill adds theirs. */
function pick(emoji: string) {
  void toggle(emoji, true)
}
</script>

<template>
  <div
    role="group"
    :aria-label="$t('cards.reactions.group')"
    class="flex flex-wrap items-center gap-1.5 px-3.5 pb-3"
    data-comment-reactions
  >
    <UTooltip
      v-for="pill in pills"
      :key="pill.emoji"
      :text="pill.who"
      :content="{ side: 'top', align: 'start', sideOffset: 6 }"
      :ui="{ content: 'h-auto rounded-lg bg-inverted px-2.5 py-1.5 ring-0 shadow-md', text: 'text-xs font-medium text-inverted' }"
    >
      <button
        type="button"
        class="inline-flex h-6 cursor-pointer items-center gap-[5px] rounded-full border border-default bg-default ps-[7px] pe-[9px] text-xs/none font-semibold text-muted tabular-nums hover:border-accented focus-visible:outline-2 focus-visible:outline-primary aria-pressed:border-primary aria-pressed:bg-tint aria-pressed:text-primary"
        :aria-pressed="pill.mine"
        :aria-label="pill.label"
        :data-reaction="pill.emoji"
        @click="toggle(pill.emoji, !pill.mine)"
      >
        <span
          class="text-[13px]"
          aria-hidden="true"
        >{{ pill.emoji }}</span>
        <span aria-hidden="true">{{ pill.count }}</span>
      </button>
    </UTooltip>
    <UPopover
      v-model:open="open"
      :content="{ align: 'start', side: 'bottom', sideOffset: 6, collisionPadding: 12, onOpenAutoFocus: (event: Event) => event.preventDefault() }"
      :ui="{ content: 'w-[322px] max-w-[calc(100vw-1.5rem)] p-2.5 bg-elevated rounded-xl shadow-md' }"
    >
      <button
        type="button"
        class="grid h-6 w-[30px] cursor-pointer place-items-center rounded-full border border-transparent text-dimmed hover:bg-accented hover:text-highlighted focus-visible:outline-2 focus-visible:outline-primary aria-expanded:border-primary aria-expanded:bg-tint aria-expanded:text-primary"
        :aria-label="$t('cards.reactions.add')"
        data-reaction-add
      >
        <UIcon
          name="i-tabler-mood-plus"
          class="size-[15px]"
        />
      </button>
      <template #content>
        <LazyEmojiPicker @pick="pick" />
      </template>
    </UPopover>
  </div>
</template>
