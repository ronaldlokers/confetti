<script setup lang="ts">
const route = useRoute()
const { t } = useI18n()
const tabs = [
  { to: '/account', label: t('account.profile') },
  { to: '/account/tokens', label: t('account.tokens') }
]
const current = computed(() => tabs.find(tab => tab.to === route.path.replace(/\/$/, '')))
</script>

<template>
  <AppPage :breadcrumb="[{ label: t('account.title'), to: '/account' }, { label: current?.label }]">
    <div class="mx-auto grid w-full max-w-[1080px] gap-6 px-4 py-6 sm:px-6 lg:grid-cols-[180px_minmax(0,1fr)] lg:gap-8 lg:py-9">
      <nav
        :aria-label="t('account.title')"
        class="flex items-start gap-1 self-start lg:flex-col lg:items-stretch"
      >
        <NuxtLink
          v-for="tab in tabs"
          :key="tab.to"
          :to="tab.to"
          class="rounded-lg px-3 py-2 text-sm text-muted hover:bg-wash aria-[current=page]:bg-tint aria-[current=page]:font-medium aria-[current=page]:text-highlighted"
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
