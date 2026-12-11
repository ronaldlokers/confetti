<script setup lang="ts">
const props = defineProps<{ markdown: string }>()
const html = computed(() => renderMarkdown(props.markdown))
</script>

<template>
  <!-- eslint-disable vue/no-v-html -->
  <!-- The renderer escapes HTML and rejects unsafe link protocols. -->
  <div
    data-card-description
    v-html="html"
  />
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
