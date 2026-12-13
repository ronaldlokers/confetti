<script setup>
const { t } = useI18n()

const mode = useColorMode()
const themeColor = ref()
onMounted(() => {
  watch(() => mode.value, () => {
    themeColor.value = getComputedStyle(document.documentElement).getPropertyValue('--ui-bg').trim()
  }, { immediate: true, flush: 'post' })
})

useHead({
  meta: [
    { name: 'viewport', content: 'width=device-width, initial-scale=1' },
    { name: 'theme-color', content: themeColor }
  ],
  link: [
    { rel: 'icon', href: '/favicon.ico', sizes: 'any' },
    { rel: 'icon', type: 'image/png', href: '/favicon-32x32.png', sizes: '32x32' },
    { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' },
    { rel: 'manifest', href: '/site.webmanifest' }
  ],
  htmlAttrs: {
    lang: 'en'
  }
})

useSeoMeta({
  title: () => t('app.name'),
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
