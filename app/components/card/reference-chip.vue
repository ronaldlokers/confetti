<script setup lang="ts">
import type { CardReference } from '#shared/contracts/card'

defineProps<{ card: Pick<CardReference, 'type' | 'title' | 'key' | 'status'> & { archived?: boolean } }>()
const cardLink = useContextualCardLink()
</script>

<template>
  <!-- The card-ref classes come from the shared Markdown chip stylesheet below. -->
  <!-- eslint-disable better-tailwindcss/no-unknown-classes -->
  <NuxtLink
    class="card-ref"
    :to="cardLink(card.key)"
    :title="card.title"
  >
    <UIcon
      v-if="card.type === 'issue'"
      name="i-tabler-circle-dot"
      class="size-3 shrink-0 text-muted"
    />
    <CardTypeIcon
      v-else
      :type="card.type"
      class="!size-3 !text-muted"
    />
    <span class="card-ref-key">{{ card.key }}</span>
    <span class="card-ref-title">{{ card.title }}</span>
    <span
      class="card-ref-status capitalize"
      :class="card.archived ? 'text-muted' : STATUS_PILL[card.status]"
    >
      {{ card.archived ? $t('cards.relationships.archived') : $t(`cards.detail.status.${card.status}`) }}
    </span>
  </NuxtLink>
  <!-- eslint-enable better-tailwindcss/no-unknown-classes -->
</template>

<style src="./card-ref.css" />
