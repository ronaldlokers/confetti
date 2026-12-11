<script setup lang="ts">
import type { BreadcrumbItem } from '@nuxt/ui'

defineProps<{ breadcrumb: BreadcrumbItem[] }>()
</script>

<template>
  <UDashboardPanel :ui="{ body: 'gap-0 p-0 sm:gap-0 sm:p-0' }">
    <template #header>
      <UDashboardNavbar>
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
