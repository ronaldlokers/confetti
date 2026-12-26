<script setup lang="ts">
import type { RouteLocationRaw } from 'vue-router'

// The section list of project settings and the account pages: chips in one
// scrolling row on a phone, a side list from lg.
const props = defineProps<{
  label: string
  items: { to: RouteLocationRaw, label: string, current: boolean }[]
}>()

const nav = useTemplateRef('nav')
const current = computed(() => props.items.find(item => item.current)?.label)

// On a phone the selected chip can be off the side of the row.
function reveal() {
  nav.value?.querySelector('[aria-current=page]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}
onMounted(reveal)
watch(current, reveal, { flush: 'post' })
</script>

<template>
  <nav
    ref="nav"
    :aria-label="label"
    class="-mx-4 flex min-w-0 scroll-px-4 gap-1.5 overflow-x-auto px-4 py-1 sm:-mx-6 sm:scroll-px-6 sm:px-6 lg:mx-0 lg:flex-col lg:gap-1 lg:self-start lg:p-0"
  >
    <NuxtLink
      v-for="item in items"
      :key="item.label"
      :to="item.to"
      :aria-current="item.current ? 'page' : undefined"
      class="flex-none text-sm text-muted hover:bg-wash aria-[current=page]:bg-tint aria-[current=page]:font-medium aria-[current=page]:text-highlighted max-lg:grid max-lg:h-11 max-lg:place-items-center max-lg:rounded-full max-lg:border max-lg:border-default max-lg:px-3.5 max-lg:font-medium max-lg:aria-[current=page]:border-primary lg:rounded-lg lg:px-3 lg:py-2"
    >
      {{ item.label }}
    </NuxtLink>
  </nav>
</template>
