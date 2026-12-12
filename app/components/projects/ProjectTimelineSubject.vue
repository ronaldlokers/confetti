<script setup lang="ts">
// A card a timeline line is about: a link while the card exists, plain text once it is gone.
// `short` shows only the key (merged lines list several cards); the title stays in the tooltip.
const props = defineProps<{ subject?: TimelineSubject, short?: boolean }>()
const text = computed(() => (props.short && props.subject?.key) || props.subject?.label)
</script>

<template>
  <NuxtLink
    v-if="subject?.href"
    :to="subject.href"
    :title="short ? subject.label : undefined"
    class="text-highlighted underline decoration-(--ui-border) underline-offset-3 hover:decoration-current"
  >
    {{ text }}
  </NuxtLink>
  <template v-else-if="subject">
    {{ text ?? $t('projects.timeline.unknownCard') }}
  </template>
</template>
