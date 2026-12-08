<script setup lang="ts">
import { authClient } from '~~/lib/auth-client'
import type { ProjectResponse } from '~~/shared/contracts/project'

const { t } = useI18n()
const colorMode = useColorMode()
const session = authClient.useSession()
const menuOpen = ref(false)
const projects = ref<ProjectResponse[]>([])

watch(menuOpen, async (open) => {
  if (!open || !session.value.data) return

  try {
    projects.value = await $fetch<ProjectResponse[]>('/api/v1/projects')
  } catch {
    projects.value = []
  }
})

defineShortcuts({
  j: () => {
    menuOpen.value = !menuOpen.value
  }
})

function closeMenu() {
  menuOpen.value = false
}

function toggleColorMode() {
  colorMode.preference = colorMode.value === 'dark' ? 'light' : 'dark'
  closeMenu()
}

async function logout() {
  await authClient.signOut()
  closeMenu()
  await navigateTo('/login')
}

const navigation = computed(() => ({
  tiles: [
    {
      label: t('navigation.home'),
      icon: 'i-tabler-home-filled',
      to: '/',
      onClick: closeMenu
    },
    ...(session.value.data
      ? [
          {
            label: t('projects.create.submit'),
            icon: 'i-tabler-plus',
            to: '/projects/new',
            onClick: closeMenu
          }
        ]
      : [])
  ],
  sections: [
    ...(session.value.data
      ? [
          {
            title: t('projects.list.title'),
            items: [
              {
                label: t('projects.create.submit'),
                icon: 'i-tabler-plus',
                to: '/projects/new',
                onClick: closeMenu
              },
              ...projects.value.map(project => ({
                label: project.name,
                icon: 'i-tabler-folder-filled',
                to: `/projects/${project.id}`,
                onClick: closeMenu
              }))
            ]
          }
        ]
      : []),
    {
      title: t('navigation.settings'),
      items: [
        {
          label: colorMode.value === 'dark'
            ? t('appearance.useLightMode')
            : t('appearance.useDarkMode'),
          icon: colorMode.value === 'dark'
            ? 'i-tabler-sun'
            : 'i-tabler-moon',
          onClick: toggleColorMode
        },
        ...(session.value.data
          ? [
              {
                label: t('auth.logout.submit'),
                icon: 'i-tabler-logout',
                onClick: logout
              }
            ]
          : [
              {
                label: t('auth.login.submit'),
                icon: 'i-tabler-login',
                to: '/login',
                onClick: closeMenu
              },
              {
                label: t('auth.register.submit'),
                icon: 'i-tabler-user-plus',
                to: '/register',
                onClick: closeMenu
              }
            ])
      ]
    }
  ]
}))
</script>

<template>
  <UPopover
    v-model:open="menuOpen"
    :content="{
      align: 'center'
    }"
    :ui="{
      content: 'w-128 p-2'
    }"
    arrow
  >
    <UButton
      :aria-label="$t('navigation.open')"
      aria-keyshortcuts="J"
      color="neutral"
      variant="ghost"
      class="gap-0 rounded-full px-1 py-0"
    >
      <img
        src="/brand/confetti-icon-128.png"
        alt=""
        width="40"
        height="40"
        class="block"
      >
      <span class="font-semibold text-lg">
        {{ $t('app.name') }}
      </span>
      <UKbd
        value="J"
        size="md"
        class="mx-1 hidden md:inline-flex"
      />
      <UIcon
        name="i-tabler-chevron-down"
        class="transition-transform"
        :class="{ 'rotate-180': menuOpen }"
      />
    </UButton>

    <template #content>
      <nav :aria-label="$t('navigation.open')">
        <NavigationMenu
          :tiles="navigation.tiles"
          :sections="navigation.sections"
        />
      </nav>
    </template>
  </UPopover>
</template>
