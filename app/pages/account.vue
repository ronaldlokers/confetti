<script setup lang="ts">
const route = useRoute()
const { t } = useI18n()
const tabs = [
  { to: '/account', label: t('account.profile') },
  { to: '/account/tokens', label: t('account.tokens') },
  { to: '/account/apps', label: t('account.apps.title') }
]
const current = computed(() => tabs.find(tab => tab.to === route.path.replace(/\/$/, '')))
</script>

<template>
  <AppPage :breadcrumb="[{ label: t('account.title'), to: '/account' }, { label: current?.label }]">
    <div class="mx-auto grid w-full max-w-[1080px] gap-6 px-4 py-6 sm:px-6 lg:grid-cols-[180px_minmax(0,1fr)] lg:gap-8 lg:py-9">
      <nav
        :aria-label="t('account.title')"
        class="-mx-4 flex gap-1.5 overflow-x-auto px-4 py-1 sm:-mx-6 sm:px-6 lg:mx-0 lg:flex-col lg:gap-1 lg:self-start lg:p-0"
      >
        <NuxtLink
          v-for="tab in tabs"
          :key="tab.to"
          :to="tab.to"
          class="flex-none text-sm text-muted hover:bg-wash max-lg:grid max-lg:h-11 max-lg:place-items-center max-lg:rounded-full max-lg:border max-lg:border-default max-lg:px-3.5 max-lg:font-medium max-lg:aria-[current=page]:border-inverted max-lg:aria-[current=page]:bg-inverted max-lg:aria-[current=page]:text-inverted lg:rounded-lg lg:px-3 lg:py-2 lg:aria-[current=page]:bg-tint lg:aria-[current=page]:font-medium lg:aria-[current=page]:text-highlighted"
        >
          {{ tab.label }}
        </NuxtLink>
      </nav>
      <div class="min-w-0">
        <NuxtPage />
      </div>
    </div>
  </AppPage>
</template>
