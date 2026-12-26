<script setup lang="ts">
import type { AdministratorListResponse, AdminUserListResponse } from '#shared/contracts/admin'

const { t } = useI18n()
const route = useRoute()

// The same request as the users page (one key, so sent once): it says whether this person is an administrator.
const { error } = await useFetch<AdminUserListResponse>('/api/v1/admin/users', { key: 'admin-users' })
const forbidden = computed(() => error.value?.statusCode === 403)
const { data: administrators } = await useAsyncData('administrator-names', async () =>
  forbidden.value ? await useRequestFetch()<AdministratorListResponse>('/api/v1/admin/administrators') : null)

const connectors = await useConnectors('admin')
const tabs = computed(() => [
  { to: '/admin', label: t('admin.users') },
  ...connectors.value.map(connector => ({ to: `/admin/connectors/${connector.id}`, label: connector.name }))
])
const current = computed(() => tabs.value.find(tab => tab.to === route.path.replace(/\/$/, '')))
// One entry is no menu.
const menu = computed(() => !forbidden.value && tabs.value.length > 1)
</script>

<template>
  <AppPage :breadcrumb="[{ label: t('admin.title'), to: '/admin' }, ...forbidden || !current ? [] : [{ label: current.label }]]">
    <div
      class="mx-auto w-full px-4 py-6 sm:px-6 lg:py-9"
      :class="menu ? 'grid max-w-[1080px] gap-6 lg:grid-cols-[180px_minmax(0,1fr)] lg:gap-8' : 'max-w-[860px]'"
    >
      <div
        v-if="forbidden"
        class="flex flex-col items-center gap-3 py-12 text-center"
      >
        <UIcon
          name="i-tabler-lock"
          class="size-7 text-dimmed"
          aria-hidden="true"
        />
        <h1 class="text-xl font-semibold text-highlighted">
          {{ t('admin.noAccess.title') }}
        </h1>
        <p class="max-w-105 text-sm text-muted">
          {{ t('admin.noAccess.text') }}
        </p>
        <p
          v-if="administrators?.names.length"
          class="text-sm text-muted"
        >
          {{ t('admin.noAccess.names', { names: administrators.names.join(', ') }) }}
        </p>
        <UButton
          to="/"
          color="neutral"
          variant="outline"
          icon="i-tabler-arrow-left"
        >
          {{ t('admin.noAccess.back') }}
        </UButton>
      </div>
      <template v-else>
        <SectionNav
          v-if="menu"
          :label="t('admin.title')"
          :items="tabs.map(tab => ({ ...tab, current: tab === current }))"
        />
        <div class="min-w-0">
          <NuxtPage />
        </div>
      </template>
    </div>
  </AppPage>
</template>
