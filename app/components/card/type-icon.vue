<script setup lang="ts">
import type { CardType } from '#shared/constants/card'

/** A card type's icon in its colour. With `label`, screen readers name the type; without, the icon is decoration. */
const props = defineProps<{ type: CardType, label?: string }>()
</script>

<template>
  <UIcon
    :name="CARD_TYPE_ICONS[props.type]"
    class="size-4 flex-none"
    :class="CARD_TYPE_COLORS[props.type]"
    :role="props.label ? 'img' : undefined"
    :aria-label="props.label"
    :aria-hidden="props.label ? undefined : 'true'"
    data-card-type-icon
  />
</template>
