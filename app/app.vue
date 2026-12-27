<script setup>
import { authClient } from '~~/lib/auth-client'

const { t } = useI18n()

const themeColor = ref()
// On the server too, so the page never flashes the default colours first.
const { data: session } = await authClient.useSession(useFetch)
const lightTheme = computed(() => session.value?.user.lightTheme ?? undefined)
const darkTheme = computed(() => session.value?.user.darkTheme ?? undefined)
// The API reference brings its own colours, so it stays on Confetti light and dark.
const route = useRoute()
useHead({
  htmlAttrs: computed(() => route.path.startsWith('/docs/')
    ? {}
    : { 'data-light-theme': lightTheme.value, 'data-dark-theme': darkTheme.value })
})
onMounted(() => {
  // Read once the page has repainted: the mode is a class on <html>, the themes are attributes there.
  const read = () => themeColor.value = getComputedStyle(document.documentElement).getPropertyValue('--ui-bg').trim()
  read()
  new MutationObserver(read).observe(document.documentElement, { attributeFilter: ['class', 'data-light-theme', 'data-dark-theme'] })
})

useHead({
  meta: [
    { name: 'viewport', content: 'width=device-width, initial-scale=1, viewport-fit=cover' },
    { name: 'theme-color', content: themeColor }
  ],
  link: [
    { rel: 'icon', href: '/favicon.ico', sizes: 'any' },
    { rel: 'icon', type: 'image/png', href: '/favicon-32x32.png', sizes: '32x32' },
    { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' },
    { rel: 'manifest', href: '/site.webmanifest' }
  ]
})

useSeoMeta({
  description: () => t('app.tagline'),
  ogTitle: () => t('app.name'),
  ogDescription: () => t('app.tagline'),
  twitterCard: 'summary'
})
</script>

<template>
  <UApp>
    <NuxtLayout>
      <NuxtPage />
    </NuxtLayout>
  </UApp>
</template>
