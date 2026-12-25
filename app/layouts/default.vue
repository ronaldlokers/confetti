<script setup lang="ts">
import type { PastSprintsResponse } from '~~/shared/contracts/past-sprints'
import type { ButtonProps, CommandPaletteGroup, CommandPaletteItem, DropdownMenuItem, NavigationMenuItem } from '@nuxt/ui'
import { authClient } from '~~/lib/auth-client'
import type { NotificationListResponse } from '~~/shared/contracts/notification'
import type { ProjectSummaryResponse } from '~~/shared/contracts/project'

const { t } = useI18n()
const route = useRoute()
const session = await authClient.useSession(useFetch)
const sessionUser = useSessionUser()
watchEffect(() => {
  const user = session.data.value?.user
  sessionUser.value = user ? { id: user.id, name: user.name, image: user.image ?? null } : null
})
const { data: projects, refresh } = await useFetch<ProjectSummaryResponse[]>('/api/v1/projects', {
  key: 'sidebar-projects',
  default: () => []
})
// Archived projects stay out of the lists; the sidebar shows the one that is open.
const { data: archivedProjects, refresh: refreshArchived } = await useFetch<ProjectSummaryResponse[]>('/api/v1/projects', {
  key: 'archived-projects',
  query: { archived: true },
  default: () => []
})

await useFetch<NotificationListResponse>('/api/v1/notifications', { key: NOTIFICATIONS_KEY, query: { limit: LATEST_NOTIFICATIONS } })
const { unread } = useNotifications()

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
useCharacterShortcut('g-i', () => {
  void navigateTo('/inbox')
})

useLiveUpdates()

// Card pages have no project id in the route, but the key's prefix names it (/cards/CF-1), which the server knows too.
const projectId = computed(() => {
  if (route.path.startsWith('/cards/')) {
    const prefix = String(route.params.key).replace(/-\d+$/, '')
    return [...projects.value, ...archivedProjects.value].find(project => project.prefix === prefix)?.id
  }
  const id = route.path.match(/^\/projects\/([^/]+)/)?.[1]
  return id === 'new' ? undefined : id
})
const currentProject = computed(() => projects.value.find(project => project.id === projectId.value))
const openArchived = computed(() => archivedProjects.value.find(project => project.id === projectId.value) ?? null)
const archivedState = useArchivedProject()
watch(openArchived, (project) => {
  archivedState.value = project
}, { immediate: true })
const roleState = useProjectRole()
watch(() => (currentProject.value ?? openArchived.value)?.role ?? null, (role) => {
  roleState.value = role
}, { immediate: true })

// A project created in this session is not in the list yet; one archived or restored in this session is in the other.
watch(projectId, (id) => {
  if (id && !currentProject.value && !openArchived.value) {
    refresh()
    refreshArchived()
  }
})

const userName = computed(() => session.data.value?.user.name ?? '')
const initials = computed(() => userName.value
  .split(/\s+/).map(word => word[0]).slice(0, 2).join('').toUpperCase())

async function logout() {
  await authClient.signOut()
  clearNuxtData(['sidebar-projects', 'account-tokens', NOTIFICATIONS_KEY])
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
  ...[...projects.value, ...(openArchived.value ? [openArchived.value] : [])].map(project => project.id === projectId.value
    ? { label: project.name, prefix: project.prefix, slot: 'project' as const, defaultOpen: true, children: pages.value, ...(project.archivedAt ? { trailingIcon: 'i-tabler-archive' } : {}) }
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
      { label: t('notifications.inbox'), icon: 'i-tabler-inbox', to: '/inbox' },
      { label: t('navigation.newProject'), icon: 'i-tabler-plus', to: '/projects/new' },
      { label: t('auth.logout.submit'), icon: 'i-tabler-logout', onSelect: logout }
    ]
  }
])

const version = useRuntimeConfig().public.version

const shownProject = computed(() => currentProject.value ?? openArchived.value ?? undefined)

// Sprints is a tab only where the past sprints page has something to show (it answers 404 otherwise).
const requestFetch = useRequestFetch()
const { data: hasSprints } = await useAsyncData('shell-sprint-history', async () => {
  const project = shownProject.value
  if (!project) return false
  if (project.mode === 'sprints') return true
  return (await requestFetch<PastSprintsResponse>(`/api/v1/projects/${project.id}/past-sprints`)).items.length > 0
}, { watch: [() => shownProject.value?.id, () => shownProject.value?.mode], default: () => false })

const planCookie = useCookie('confetti-plan-tab', { default: () => 'backlog', maxAge: 60 * 60 * 24 * 365, sameSite: 'lax' })
const planPage = computed(() => route.path.match(/^\/projects\/[^/]+\/(backlog|epics|past-sprints)\/?$/)?.[1])
watch(planPage, (page) => {
  if (page) planCookie.value = page
}, { immediate: true })

const planTabs = computed(() => [
  { key: 'backlog', label: t('projects.detail.backlog') },
  { key: 'epics', label: t('projects.epics.title') },
  ...(hasSprints.value ? [{ key: 'past-sprints', label: t('navigation.sprints') }] : [])
])

const rail = computed<ShellLink[]>(() => {
  const base = `/projects/${projectId.value}`
  const path = route.path.replace(/\/$/, '')
  // A remembered tab that this project does not have (or a cookie someone edited) falls back to the backlog.
  const last = planTabs.value.find(tab => tab.key === planCookie.value)?.key ?? 'backlog'
  return [
    { key: 'overview', label: t('projects.detail.overview'), icon: 'i-tabler-layout-dashboard', to: base, active: path === base },
    { key: 'plan', label: t('navigation.plan'), icon: 'i-tabler-clipboard-list', to: `${base}/${last}`, active: !!planPage.value },
    { key: 'board', label: t('projects.detail.board'), icon: 'i-tabler-layout-kanban', to: `${base}/board`, active: path === `${base}/board` },
    { key: 'settings', label: t('projects.detail.settings'), icon: 'i-tabler-settings', to: `${base}/settings`, active: path === `${base}/settings` }
  ]
})

const userMenu = computed<DropdownMenuItem[][]>(() => [[
  { label: t('account.title'), icon: 'i-tabler-user', to: '/account' },
  { label: t('auth.logout.submit'), icon: 'i-tabler-logout', onSelect: logout }
], [
  { type: 'label', label: t('app.version', { version }) }
]])

provide(SHELL_KEY, reactive({
  project: shownProject,
  projects,
  rail,
  tabs: computed(() => planPage.value
    ? planTabs.value.map(tab => ({ ...tab, to: `/projects/${projectId.value}/${tab.key}`, active: tab.key === planPage.value }))
    : []),
  userName,
  initials,
  userMenu: computed<DropdownMenuItem[][]>(() => [
    [{ type: 'label', label: userName.value }],
    ...userMenu.value
  ]),
  searchKbds: computed(() => shortcuts.value ? ['J'] : ['meta', 'K']),
  openSearch: () => {
    searchOpen.value = true
  }
}))
</script>

<template>
  <UDashboardGroup unit="rem">
    <!-- Below lg only: from lg up every page draws the top bar and rail itself (AppPage). -->
    <UDashboardSidebar
      v-model:open="drawerOpen"
      role="complementary"
      :aria-label="$t('navigation.sidebar')"
      :ui="{ root: 'bg-muted lg:hidden', content: 'w-76 max-w-[calc(100%-3rem)]', header: 'px-3', body: 'px-2', footer: 'px-2' }"
      :toggle="closeToggle"
      :menu="{ title: $t('navigation.drawer'), description: $t('navigation.drawerDescription') }"
    >
      <template #header>
        <NuxtLink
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
      </template>

      <template #default>
        <UDashboardSearchButton
          :label="$t('navigation.search')"
          :kbds="shortcuts ? ['J'] : ['meta', 'K']"
        />
        <NuxtLink
          to="/inbox"
          class="flex h-11 flex-none items-center gap-2.5 rounded-md px-2.5 text-sm font-medium text-muted hover:text-highlighted focus-visible:outline-2 focus-visible:outline-primary aria-[current=page]:bg-tint aria-[current=page]:text-primary"
          data-inbox-link
        >
          <UIcon
            name="i-tabler-inbox"
            class="size-5"
          />
          <span class="flex-1">{{ $t('notifications.inbox') }}</span>
          <NotificationsCount :count="unread" />
        </NuxtLink>
        <UNavigationMenu
          :key="projectId"
          :items="navigation"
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

      <template #footer>
        <div class="w-full border-t border-default pt-3">
          <UDropdownMenu
            :items="userMenu"
            :content="{ align: 'start' }"
          >
            <UButton
              color="neutral"
              variant="ghost"
              block
              class="justify-start gap-2.5"
            >
              <span
                aria-hidden="true"
                class="grid size-8 shrink-0 place-items-center rounded-full text-xs font-semibold text-on-solid [background:var(--avatar-2)]"
              >{{ initials }}</span>
              <span class="min-w-0 flex-1 text-left">
                <span class="block truncate text-sm font-semibold text-highlighted">{{ userName }}</span>
                <span class="block text-xs font-normal text-muted">{{ t('account.title') }}</span>
              </span>
              <UIcon
                name="i-tabler-chevron-down"
                class="size-4 shrink-0 text-muted"
              />
            </UButton>
          </UDropdownMenu>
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

    <div class="flex min-w-0 flex-1">
      <slot />
    </div>
  </UDashboardGroup>
</template>
