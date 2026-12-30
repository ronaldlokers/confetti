<script setup lang="ts">
const route = useRoute()
const { t } = useI18n()
const tabs = [
  { to: '/account', label: t('account.profile') },
  { to: '/account/notifications', label: t('account.push.title') },
  { to: '/account/tokens', label: t('account.tokens') },
  { to: '/account/apps', label: t('account.apps.title') }
]
const current = computed(() => tabs.find(tab => tab.to === route.path.replace(/\/$/, '')))
</script>

<template>
  <AppPage :breadcrumb="[{ label: t('account.title'), to: '/account' }, { label: current?.label }]">
    <div class="mx-auto grid w-full max-w-[1080px] gap-6 px-4 py-6 sm:px-6 lg:grid-cols-[180px_minmax(0,1fr)] lg:gap-8 lg:py-9">
      <SectionNav
        :label="t('account.title')"
        :items="tabs.map(tab => ({ ...tab, current: tab === current }))"
      />
      <div class="min-w-0">
        <NuxtPage />
      </div>
    </div>
  </AppPage>
</template>
