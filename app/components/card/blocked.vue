<script setup lang="ts">
import type { CardResponse } from '#shared/contracts/card'

const props = defineProps<{ card: Pick<CardResponse, 'blockers'> }>()
const keys = computed(() => props.card.blockers?.filter(item => item.active).map(item => item.key).join(', '))
</script>

<template>
  <span
    v-if="keys"
    class="inline-flex h-5 shrink-0 items-center gap-1 rounded-full bg-warning/10 px-2 text-[11px] font-semibold text-warning"
    :title="$t('cards.relationships.waiting', { keys })"
  >
    <UIcon
      name="i-tabler-ban"
      class="size-3"
    />
    {{ $t('cards.relationships.blocked') }}
  </span>
</template>
