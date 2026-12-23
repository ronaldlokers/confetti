<script setup lang="ts">
import type { CardAssignee } from '#shared/contracts/card'

defineProps<{ person: Pick<CardAssignee, 'name' | 'image' | 'agent'> }>()
</script>

<template>
  <UAvatar
    v-if="person.agent"
    icon="i-tabler-robot"
    alt=""
    aria-hidden="true"
    class="size-6 flex-none bg-primary/15 text-primary"
  />
  <UAvatar
    v-else
    :src="person.image ?? undefined"
    :text="initials(person.name)"
    alt=""
    aria-hidden="true"
    class="size-6 flex-none"
    :style="person.image ? undefined : { background: avatarGradient(person.name) }"
    :ui="{ fallback: 'text-[10px] font-semibold text-on-solid' }"
  />
</template>
