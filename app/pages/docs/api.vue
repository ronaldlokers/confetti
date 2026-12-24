<script setup lang="ts">
const { t } = useI18n()

// The reference scrolls the document itself, which Scalar needs to follow the section in view.
definePageMeta({ layout: false })
useHead({ title: () => t('apiReference.title') })
</script>

<template>
  <div class="min-h-dvh bg-default text-default">
    <!-- A nav and not a header: on small screens Scalar adds the banner of the page itself. -->
    <nav
      :aria-label="t('app.name')"
      class="sticky top-0 z-20 flex h-(--ui-header-height) items-center gap-3 border-b border-default bg-muted px-4 text-sm sm:px-6"
    >
      <span class="font-bold text-highlighted max-sm:sr-only">{{ t('app.name') }}</span>
      <span class="whitespace-nowrap text-muted">{{ t('apiReference.title') }}</span>
      <span class="rounded-full border border-default px-2 text-xs leading-5 font-medium text-muted">{{ t('apiReference.version') }}</span>
      <UButton
        class="ms-auto"
        color="neutral"
        variant="outline"
        icon="i-tabler-download"
        to="/api/v1/openapi.json"
        external
        download="openapi.json"
        :aria-label="t('apiReference.download')"
      >
        <span class="max-md:hidden">{{ t('apiReference.download') }}</span>
      </UButton>
      <!-- A full page load, so none of the renderer's styles stay behind in the app. -->
      <UButton
        to="/"
        external
      >
        {{ t('apiReference.open') }}
      </UButton>
    </nav>
    <ApiReferenceViewer />
  </div>
</template>
