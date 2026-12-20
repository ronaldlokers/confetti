<script setup lang="ts">
defineProps<{ mobile: boolean }>()
const open = defineModel<boolean>('open', { required: true })
</script>

<template>
  <UDrawer
    v-if="mobile"
    v-model:open="open"
    :title="$t('cards.relationships.add')"
    :ui="{ content: 'rounded-t-[18px] bg-elevated' }"
  >
    <template #content>
      <slot />
    </template>
  </UDrawer>
  <div
    v-else-if="open"
    role="dialog"
    :aria-label="$t('cards.relationships.add')"
    class="overflow-hidden rounded-xl border border-default bg-elevated shadow-lg"
  >
    <slot />
  </div>
</template>
