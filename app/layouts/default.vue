<script setup lang="ts">
import type { PastSprintsResponse } from '~~/shared/contracts/past-sprints'
import type { CommandPaletteGroup, CommandPaletteItem, DropdownMenuItem } from '@nuxt/ui'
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
// Archived projects stay out of the lists; the switcher shows the one that is open.
const { data: archivedProjects, refresh: refreshArchived } = await useFetch<ProjectSummaryResponse[]>('/api/v1/projects', {
  key: 'archived-projects',
  query: { archived: true },
  default: () => []
})

await useFetch<NotificationListResponse>('/api/v1/notifications', { key: NOTIFICATIONS_KEY, query: { limit: LATEST_NOTIFICATIONS } })

const searchOpen = ref(false)
const shortcuts = useCharacterShortcut('j', () => {
  searchOpen.value = !searchOpen.value
})
useCharacterShortcut('g-i', () => {
  void navigateTo('/inbox')
})

useLiveUpdates()

const { data: reminders } = useMyReminders()
const timeZone = useTimeZone()
const now = useNow()
const dueReminders = computed(() => countDue(reminders.value ?? [], now.value, timeZone.value))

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
  await turnOffPush()
  await authClient.signOut()
  clearNuxtData(['sidebar-projects', 'account-tokens', NOTIFICATIONS_KEY, MY_REMINDERS_KEY])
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
      { label: t('today.title'), icon: 'i-tabler-calendar-event', to: '/today' },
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
// The table is another view of the backlog, so it sits under that tab.
const planPage = computed(() => route.path.match(/^\/projects\/[^/]+\/(backlog|table|epics|past-sprints)\/?$/)?.[1]?.replace('table', 'backlog'))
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
  ...((session.data.value?.user as { isAdmin?: boolean } | undefined)?.isAdmin
    ? [{ label: t('admin.title'), icon: 'i-tabler-shield', to: '/admin' }]
    : []),
  { label: t('auth.logout.submit'), icon: 'i-tabler-logout', onSelect: logout }
], [
  { type: 'label', label: t('app.version', { version }) }
]])

provide(SHELL_KEY, reactive({
  project: shownProject,
  projects,
  rail,
  dueReminders,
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
  <UDashboardGroup
    unit="rem"
    class="ps-[env(safe-area-inset-left)] pe-[env(safe-area-inset-right)]"
  >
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
