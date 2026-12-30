<script setup lang="ts">
// List or Table: two views of the same issues, so the filters in the URL come along.
const props = defineProps<{ projectId: string }>()
const route = useRoute()
const views = computed(() => {
  const { card: _card, archived: _archived, sort: _sort, ...query } = route.query
  // The list is grouped by section and cannot filter on it.
  const { section: _section, ...listQuery } = query
  return [
    { key: 'list', path: `/projects/${props.projectId}/backlog`, query: listQuery },
    { key: 'title', path: `/projects/${props.projectId}/table`, query }
  ].map(view => ({ ...view, to: { path: view.path, query: view.query }, current: route.path === view.path }))
})
</script>

<template>
  <nav
    class="flex"
    :aria-label="$t('projects.table.view')"
    data-view-switcher
  >
    <div class="flex gap-0.5 rounded-[9px] border border-default bg-elevated p-0.5 max-md:w-full">
      <NuxtLink
        v-for="view in views"
        :key="view.key"
        :to="view.to"
        :aria-current="view.current ? 'page' : undefined"
        class="grid h-10 place-items-center rounded-[7px] px-3 text-[13px] font-medium focus-visible:outline-2 focus-visible:outline-primary max-md:flex-1 md:h-7"
        :class="view.current ? 'bg-tint text-highlighted' : 'text-muted hover:text-highlighted'"
      >
        {{ $t(`projects.table.${view.key}`) }}
      </NuxtLink>
    </div>
  </nav>
</template>
