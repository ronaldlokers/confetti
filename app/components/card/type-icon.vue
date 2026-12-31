<script setup lang="ts">
import type { CardType } from '#shared/constants/card'
import type { CardResponse } from '#shared/contracts/card'

/** A card type's icon in its colour: the project's type when the card carries it, else the plain one of its level.
 * With `label`, screen readers name the type; without, the icon is decoration. */
const props = defineProps<{ type: CardType, cardType?: CardResponse['cardType'], label?: string }>()
</script>

<template>
  <UIcon
    :name="props.cardType ? `i-tabler-${props.cardType.icon}` : CARD_TYPE_ICONS[props.type]"
    class="size-4 flex-none"
    :class="!props.cardType && CARD_TYPE_COLORS[props.type]"
    :style="props.cardType && { color: `var(--swatch-${props.cardType.color})` }"
    :role="props.label ? 'img' : undefined"
    :aria-label="props.label"
    :title="props.label"
    :aria-hidden="props.label ? undefined : 'true'"
    data-card-type-icon
  />
</template>
