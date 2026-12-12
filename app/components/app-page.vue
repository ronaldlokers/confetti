<script setup lang="ts">
import type { BreadcrumbItem, ButtonProps } from '@nuxt/ui'

defineProps<{ breadcrumb: BreadcrumbItem[] }>()
const { t } = useI18n()
// Nuxt UI forwards attrs to the toggle button, but its prop type does not list aria-label.
const toggle = { 'aria-label': t('navigation.open') } as ButtonProps
</script>

<template>
  <UDashboardPanel :ui="{ body: 'gap-0 p-0 sm:gap-0 sm:p-0' }">
    <template #header>
      <UDashboardNavbar :toggle="toggle">
        <template #leading>
          <UBreadcrumb
            :items="breadcrumb"
            color="neutral"
            separator-icon="i-tabler-slash"
            :ui="{ separatorIcon: 'size-4 text-dimmed' }"
          />
        </template>
        <template #right>
          <slot name="actions" />
        </template>
      </UDashboardNavbar>
    </template>
    <template #body>
      <slot />
    </template>
  </UDashboardPanel>
</template>
