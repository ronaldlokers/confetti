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
[data-card-description] {
  color: var(--ui-text);
  line-height: 1.75rem;
}

[data-card-description] > :deep(* + *) {
  margin-top: 1rem;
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
  padding: 0.125rem 0.25rem;
  background: var(--ui-bg-elevated);
  border-radius: 0.25rem;
}

[data-card-description] :deep(h2) {
  margin-top: 2rem;
  font-size: 1.5rem;
  font-weight: 600;
  line-height: 2rem;
}

[data-card-description] :deep(h3) {
  margin-top: 1.5rem;
  font-size: 1.25rem;
  font-weight: 600;
  line-height: 1.75rem;
}

[data-card-description] :deep(h4) {
  margin-top: 1.25rem;
  font-size: 1.125rem;
  font-weight: 600;
  line-height: 1.75rem;
}

[data-card-description] :deep(h5),
[data-card-description] :deep(h6) {
  margin-top: 1rem;
  font-weight: 600;
}

[data-card-description] :deep(ol),
[data-card-description] :deep(ul) {
  padding-left: 1.5rem;
}

[data-card-description] :deep(ol) {
  list-style: decimal;
}

[data-card-description] :deep(ul) {
  list-style: disc;
}

[data-card-description] :deep(pre) {
  padding: 1rem;
  overflow-x: auto;
  background: var(--ui-bg-elevated);
  border-radius: 0.5rem;
}

[data-card-description] :deep(pre code) {
  padding: 0;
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
