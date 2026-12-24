<script setup lang="ts">
import type { CardReference } from '#shared/contracts/card'

const props = defineProps<{
  markdown: string
  /** Project whose people the text can mention. */
  projectId?: string
}>()
const references = useCardReferences()
const contextualLink = useContextualCardLink()
const { t } = useI18n()
const people = useProjectPeople(() => props.projectId)

const labels = useCardLinkLabels()
const html = computed(() => renderMarkdown(props.markdown, { reference: references.get, labels: labels.value }, { person: people.person, gone: t('cards.mentions.gone') }))
onMounted(() => watch(() => cardLinkKeys(props.markdown), keys => references.load(keys), { immediate: true }))
onMounted(() => watch(() => props.markdown.includes('](/people/') && props.projectId, mentions => mentions && people.load(), { immediate: true }))

const linkOf = (event: Event) => (event.target as Element | null)?.closest?.<HTMLAnchorElement>('a[data-card-ref]')

// Card links open in the app: in the side panel on the backlog and board, otherwise the card page. So do mentions.
function open(event: MouseEvent) {
  const link = linkOf(event) ?? (event.target as Element | null)?.closest?.<HTMLAnchorElement>('a[data-mention]')
  if (!link || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  event.preventDefault()
  navigateTo(link.dataset.cardRef ? contextualLink(link.dataset.cardRef) : link.getAttribute('href'))
}

// Fixed to the viewport, in the body, so a scrolling or clipping container (the comments) never cuts it off.
const preview = ref<{ card: CardReference, top: number, left: number, above: boolean }>()
function showPreview(event: Event) {
  const link = linkOf(event)
  const card = link && references.get(link.dataset.cardRef!)
  if (!link || !card) return
  const target = link.getBoundingClientRect()
  // Above the link when there is no room for it below.
  const above = target.bottom + 180 > window.innerHeight && target.top > 180
  preview.value = {
    card,
    top: above ? target.top - 8 : target.bottom + 8,
    left: Math.max(8, Math.min(target.left, window.innerWidth - 308)),
    above
  }
}
function hidePreview(event: Event) {
  if (linkOf(event)) preview.value = undefined
}
// Fixed in place, it would stay behind when the page or a container scrolls.
const hideOnScroll = () => (preview.value = undefined)
onMounted(() => window.addEventListener('scroll', hideOnScroll, { capture: true, passive: true }))
onBeforeUnmount(() => window.removeEventListener('scroll', hideOnScroll, { capture: true }))
</script>

<template>
  <div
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
    <!-- Card links draw their type icons with these icons' CSS. -->
    <span class="hidden"><UIcon
      v-for="icon in CARD_TYPE_ICONS"
      :key="icon"
      :name="icon"
    /></span>
    <Teleport to="body">
      <div
        v-if="preview"
        role="tooltip"
        data-card-preview
        class="pointer-events-none fixed z-50 flex w-[300px] flex-col gap-2 rounded-xl border border-default bg-default px-3.5 py-3 text-[13px] leading-snug shadow-lg"
        :class="preview.above && '-translate-y-full'"
        :style="{ top: `${preview.top}px`, left: `${preview.left}px` }"
      >
        <span class="flex items-center gap-2">
          <CardKey :card-key="preview.card.key" />
          <span class="flex items-center gap-1 text-[11px] text-dimmed"><CardTypeIcon
            :type="preview.card.type"
            class="size-3.5"
          />{{ $t(`cards.detail.type.${preview.card.type}`) }}</span>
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
          <CardTypeIcon
            type="epic"
            class="size-3.5"
          />
          {{ $t('cards.detail.type.epic') }} <CardKey :card-key="preview.card.epic.key" /> {{ preview.card.epic.title }}
        </span>
        <span
          v-if="preview.card.taskCount"
          class="text-xs text-dimmed"
        >{{ $t('cards.detail.tasks.progress', { done: preview.card.doneTaskCount, total: preview.card.taskCount }) }}</span>
      </div>
    </Teleport>
  </div>
</template>

<style src="./card-ref.css" />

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

[data-card-description] :deep(a:not(.card-ref, .mention)) {
  color: var(--ui-primary);
  text-decoration: underline;
  text-underline-offset: 2px;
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
