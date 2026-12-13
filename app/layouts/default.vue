<script setup lang="ts">
import type { ButtonProps, CommandPaletteGroup, CommandPaletteItem, DropdownMenuItem, NavigationMenuItem } from '@nuxt/ui'
import { authClient } from '~~/lib/auth-client'
import type { ProjectResponse } from '~~/shared/contracts/project'

const { t } = useI18n()
const route = useRoute()
const session = await authClient.useSession(useFetch)
const { data: projects, refresh } = await useFetch<ProjectResponse[]>('/api/v1/projects', {
  key: 'sidebar-projects',
  default: () => []
})

const closeToggle = { 'aria-label': t('navigation.close') } as ButtonProps
const searchOpen = ref(false)
// The sidebar's own auto-close watches the layout's route, which does not follow client-side navigation, so close on the router instead.
const drawerOpen = ref(false)
// The hook outlives the layout unless removed: the layout remounts after logging out and in again.
onBeforeUnmount(useRouter().afterEach(() => {
  drawerOpen.value = false
}))
const shortcuts = useCharacterShortcut('j', () => {
  searchOpen.value = !searchOpen.value
})

// Card pages have no project id in the route, but the key's prefix names it (/cards/CF-1), which the server knows too.
const projectId = computed(() => {
  if (route.path.startsWith('/cards/')) {
    const prefix = String(route.params.key).replace(/-\d+$/, '')
    return projects.value.find(project => project.prefix === prefix)?.id
  }
  const id = route.path.match(/^\/projects\/([^/]+)/)?.[1]
  return id === 'new' ? undefined : id
})
const currentProject = computed(() => projects.value.find(project => project.id === projectId.value))

// A project created in this session is not in the list yet.
watch(projectId, (id) => {
  if (id && !currentProject.value) refresh()
})

const userName = computed(() => session.data.value?.user.name ?? '')
const initials = computed(() => userName.value
  .split(/\s+/).map(word => word[0]).slice(0, 2).join('').toUpperCase())

async function logout() {
  await authClient.signOut()
  clearNuxtData('sidebar-projects')
  await navigateTo('/login')
}

const pages = computed(() => {
  const base = `/projects/${projectId.value}`
  return [
    { label: t('projects.detail.overview'), icon: 'i-tabler-layout-dashboard', to: base, exact: true },
    { label: t('projects.detail.backlog'), icon: 'i-tabler-list', to: `${base}/backlog` },
    { label: t('projects.detail.board'), icon: 'i-tabler-layout-kanban', to: `${base}/board` },
    { label: t('projects.epics.title'), icon: 'i-tabler-bolt', to: `${base}/epics` },
    { label: t('projects.detail.settings'), icon: 'i-tabler-settings', to: `${base}/settings` }
  ]
})

// Project items carry their key prefix for the leading tile; Nuxt UI's slot types don't know the extra field.
const prefixOf = (item: unknown) => (item as { prefix?: string }).prefix ?? ''

const navigation = computed<NavigationMenuItem[]>(() => [
  { label: t('projects.list.title'), type: 'label' },
  ...projects.value.map(project => project.id === projectId.value
    ? { label: project.name, prefix: project.prefix, slot: 'project' as const, defaultOpen: true, children: pages.value }
    : { label: project.name, prefix: project.prefix, slot: 'project' as const, to: `/projects/${project.id}` }),
  { label: t('navigation.newProject'), icon: 'i-tabler-plus', to: '/projects/new' }
])

const groups = computed<CommandPaletteGroup<CommandPaletteItem>[]>(() => [
  {
    id: 'projects',
    label: t('projects.list.title'),
    items: projects.value.map(project => ({
      label: project.name,
      prefix: project.prefix,
      slot: 'project' as const,
      to: `/projects/${project.id}`
    }))
  },
  ...(currentProject.value
    ? [{ id: 'pages', label: currentProject.value.name, items: pages.value }]
    : []),
  {
    id: 'actions',
    label: t('navigation.actions'),
    items: [
      { label: t('navigation.newProject'), icon: 'i-tabler-plus', to: '/projects/new' },
      { label: t('auth.logout.submit'), icon: 'i-tabler-logout', onSelect: logout }
    ]
  }
])

const userMenu = computed<DropdownMenuItem[]>(() => [
  {
    label: t('navigation.characterShortcuts'),
    type: 'checkbox',
    checked: shortcuts.value,
    onUpdateChecked: (checked) => {
      shortcuts.value = checked
    }
  },
  { label: t('auth.logout.submit'), icon: 'i-tabler-logout', onSelect: logout }
])
</script>

<template>
  <UDashboardGroup
    unit="rem"
    storage-key="confetti-sidebar"
  >
    <UDashboardSidebar
      v-model:open="drawerOpen"
      collapsible
      :default-size="15"
      :collapsed-size="3.5"
      :ui="{ root: 'min-w-14 bg-muted', content: 'w-76 max-w-[calc(100%-3rem)]', header: 'px-3', body: 'px-2', footer: 'px-2' }"
      :toggle="closeToggle"
      :menu="{ title: $t('navigation.drawer'), description: $t('navigation.drawerDescription') }"
    >
      <template #header="{ collapsed }">
        <NuxtLink
          v-if="!collapsed"
          to="/"
          class="flex min-w-0 items-center gap-2 rounded-md focus-visible:outline-2 focus-visible:outline-primary"
        >
          <img
            src="/brand/confetti-icon-128.png"
            alt=""
            width="28"
            height="28"
          >
          <span class="truncate text-lg font-semibold">{{ $t('app.name') }}</span>
        </NuxtLink>
        <UDashboardSidebarCollapse :class="{ 'ms-auto': !collapsed }" />
      </template>

      <template #default="{ collapsed }">
        <UDashboardSearchButton
          :collapsed="collapsed"
          :label="$t('navigation.search')"
          :kbds="shortcuts ? ['J'] : ['meta', 'K']"
        />
        <UNavigationMenu
          :key="projectId"
          :items="navigation"
          :collapsed="collapsed"
          :aria-label="$t('navigation.main')"
          orientation="vertical"
          tooltip
          popover
        >
          <template #project-leading="{ item }">
            <ProjectTile
              :prefix="prefixOf(item)"
              :current="prefixOf(item) === currentProject?.prefix"
            />
          </template>
        </UNavigationMenu>
      </template>

      <template #footer="{ collapsed }">
        <div
          class="flex w-full items-center gap-1"
          :class="{ 'flex-col': collapsed }"
        >
          <UDropdownMenu
            :items="userMenu"
            :content="{ align: 'start' }"
            class="min-w-0 flex-1"
          >
            <UButton
              color="neutral"
              variant="ghost"
              block
              :square="collapsed"
              :avatar="{ text: initials, alt: '' }"
              :label="collapsed ? undefined : userName"
              :aria-label="userName"
              class="justify-start"
            />
          </UDropdownMenu>
          <UColorModeButton
            color="neutral"
            variant="ghost"
          />
        </div>
      </template>
    </UDashboardSidebar>

    <UDashboardSearch
      v-model:open="searchOpen"
      :groups="groups"
      :title="$t('navigation.search')"
      :description="$t('navigation.searchDescription')"
      :placeholder="$t('navigation.searchPlaceholder')"
      preserve-group-order
    >
      <template #project-leading="{ item }">
        <ProjectTile
          :prefix="prefixOf(item)"
          :current="prefixOf(item) === currentProject?.prefix"
        />
      </template>
    </UDashboardSearch>

    <slot />
  </UDashboardGroup>
</template>
