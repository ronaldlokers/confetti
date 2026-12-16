<script setup lang="ts">
import type { CardReference } from '#shared/contracts/card'
import { CARD_STATUSES, CARD_TYPES } from '#shared/constants/card'

const props = defineProps<{ markdown: string }>()
const { t } = useI18n()
const references = useCardReferences()
const contextualLink = useContextualCardLink()

const labels = computed(() => ({
  type: Object.fromEntries(CARD_TYPES.map(type => [type, t(`cards.detail.type.${type}`)])) as Record<(typeof CARD_TYPES)[number], string>,
  status: Object.fromEntries(CARD_STATUSES.map(status => [status, t(`cards.detail.status.${status}`)])) as Record<(typeof CARD_STATUSES)[number], string>,
  unavailable: t('cards.links.unavailable'),
  unavailableSuffix: t('cards.links.unavailableSuffix')
}))
const html = computed(() => renderMarkdown(props.markdown, { reference: references.get, labels: labels.value }))
onMounted(() => watch(() => cardLinkKeys(props.markdown), keys => references.load(keys), { immediate: true }))

const root = useTemplateRef('root')
const linkOf = (event: Event) => (event.target as Element | null)?.closest?.<HTMLAnchorElement>('a[data-card-ref]')

// Card links open in the app: in the side panel on the backlog and board, otherwise the card page.
function open(event: MouseEvent) {
  const link = linkOf(event)
  if (!link || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  event.preventDefault()
  navigateTo(contextualLink(link.dataset.cardRef!))
}

const preview = ref<{ card: CardReference, top: number, left: number }>()
function showPreview(event: Event) {
  const link = linkOf(event)
  const card = link && references.get(link.dataset.cardRef!)
  if (!link || !card || !root.value) return
  const box = root.value.getBoundingClientRect()
  const target = link.getBoundingClientRect()
  preview.value = {
    card,
    top: target.bottom - box.top + 8,
    left: Math.max(0, Math.min(target.left - box.left, box.width - 300))
  }
}
function hidePreview(event: Event) {
  if (linkOf(event)) preview.value = undefined
}
</script>

<template>
  <div
    ref="root"
    class="relative"
    @click="open"
    @mouseover="showPreview"
    @mouseout="hidePreview"
    @focusin="showPreview"
    @focusout="hidePreview"
  >
    <!-- eslint-disable vue/no-v-html -->
    <!-- The renderer escapes HTML and rejects unsafe link protocols. -->
    <div
      data-card-description
      v-html="html"
    />
    <!-- eslint-enable vue/no-v-html -->
    <div
      v-if="preview"
      role="tooltip"
      data-card-preview
      class="pointer-events-none absolute z-10 flex w-[300px] flex-col gap-2 rounded-xl border border-default bg-default px-3.5 py-3 text-[13px] leading-snug shadow-lg"
      :style="{ top: `${preview.top}px`, left: `${preview.left}px` }"
    >
      <span class="flex items-center gap-2">
        <CardKey :card-key="preview.card.key" />
        <span class="text-[11px] text-dimmed">{{ $t(`cards.detail.type.${preview.card.type}`) }}</span>
        <span class="flex-1" />
        <span
          class="inline-flex h-5 items-center rounded-full px-2 text-xs font-medium"
          :class="STATUS_PILL[preview.card.status]"
        >{{ $t(`cards.detail.status.${preview.card.status}`) }}</span>
      </span>
      <b class="text-sm font-semibold text-highlighted">{{ preview.card.title }}</b>
      <span
        v-if="preview.card.epic"
        class="flex items-center gap-1.5 text-muted"
      >
        <UIcon
          name="i-tabler-stack-2"
          class="size-3.5"
        />
        {{ $t('cards.detail.type.epic') }} <CardKey :card-key="preview.card.epic.key" /> {{ preview.card.epic.title }}
      </span>
      <span
        v-if="preview.card.taskCount"
        class="text-xs text-dimmed"
      >{{ $t('cards.detail.tasks.progress', { done: preview.card.doneTaskCount, total: preview.card.taskCount }) }}</span>
    </div>
  </div>
</template>

<style scoped>
/* The design's `.md`: 14px at 1.65, 12px between blocks. Markdown headings are shifted down a level by the renderer. */
[data-card-description] {
  font-size: 0.875rem;
  line-height: 1.65;
  color: var(--ui-text);
}

[data-card-description] > :deep(*) {
  margin: 0 0 0.75rem;
}

[data-card-description] :deep(a) {
  color: var(--ui-primary);
  text-decoration: underline;
  text-underline-offset: 2px;
}

/* The design's `.ref`: a chip with type icon, key, title and status. */
[data-card-description] :deep(.card-ref) {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 360px;
  height: 20px;
  box-sizing: border-box;
  padding: 0 2px 0 6px;
  font-size: 13px;
  line-height: 1;
  color: var(--ui-text);
  text-decoration: none;
  vertical-align: -5px;
  white-space: nowrap;
  background: var(--ui-bg);
  border: 1px solid var(--ui-border);
  border-radius: 6px;
}

[data-card-description] :deep(a.card-ref:hover),
[data-card-description] :deep(a.card-ref:focus-visible) {
  background: color-mix(in oklab, var(--ui-primary) 12%, transparent);
  border-color: var(--ui-primary);
}

[data-card-description] :deep(.card-ref-key) {
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--ui-primary);
}

[data-card-description] :deep(.card-ref-title) {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  color: var(--ui-text-muted);
}

[data-card-description] :deep(a.card-ref:hover .card-ref-title) {
  color: var(--ui-text);
}

[data-card-description] :deep(.card-ref-gone) {
  padding: 0 6px;
  color: var(--ui-text-dimmed);
  cursor: default;
  background: none;
  border-style: dashed;
}

[data-card-description] :deep(.card-ref-icon) {
  flex: none;
  width: 12px;
  height: 12px;
  color: var(--ui-text-muted);
}

[data-card-description] :deep(.card-link .card-ref-icon) {
  display: inline;
  margin-right: 4px;
  color: inherit;
  vertical-align: -1px;
}

[data-card-description] :deep(.card-ref-status) {
  display: inline-flex;
  flex: none;
  align-items: center;
  height: 15px;
  padding: 0 6px;
  font-size: 11px;
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
  text-decoration: none;
  border-radius: 999px;
}

[data-card-description] :deep(.card-link .card-ref-status) {
  margin-left: 5px;
  vertical-align: 1px;
}

[data-card-description] :deep(blockquote) {
  padding-left: 1rem;
  color: var(--ui-text-muted);
  border-left: 4px solid var(--ui-border);
}

[data-card-description] :deep(code) {
  padding: 1px 5px;
  font: 13px ui-monospace, SFMono-Regular, Menlo, monospace;
  background: var(--ui-bg-accented);
  border-radius: 4px;
}

[data-card-description] :deep(h2),
[data-card-description] :deep(h3),
[data-card-description] :deep(h4),
[data-card-description] :deep(h5),
[data-card-description] :deep(h6) {
  margin: 1.125rem 0 0.5rem;
  font-size: 0.9375rem;
  font-weight: 600;
  line-height: 1.65;
}

[data-card-description] :deep(h2) {
  font-size: 1.125rem;
}

[data-card-description] :deep(h3) {
  font-size: 1rem;
}

[data-card-description] > :deep(:first-child) {
  margin-top: 0;
}

[data-card-description] :deep(ol),
[data-card-description] :deep(ul) {
  padding-left: 1.25rem;
}

[data-card-description] :deep(ol) {
  list-style: decimal;
}

[data-card-description] :deep(ul) {
  list-style: disc;
}

[data-card-description] :deep(pre) {
  padding: 14px 16px;
  overflow-x: auto;
  background: var(--ui-bg);
  border: 1px solid var(--ui-border);
  border-radius: 10px;
}

[data-card-description] :deep(pre code) {
  padding: 0;
  font-size: 12.5px;
  line-height: 1.7;
  background: transparent;
}

[data-card-description] :deep(table) {
  width: 100%;
  border-collapse: collapse;
}

[data-card-description] :deep(td),
[data-card-description] :deep(th) {
  padding: 0.5rem;
  border: 1px solid var(--ui-border);
}

[data-card-description] :deep(th) {
  text-align: left;
  background: var(--ui-bg-elevated);
}
</style>
