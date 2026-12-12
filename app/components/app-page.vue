<script setup lang="ts">
import type { BreadcrumbItem, ButtonProps } from '@nuxt/ui'

// `prefix` is the project key, shown as a small tile before the first crumb (the project name).
defineProps<{ breadcrumb: BreadcrumbItem[], prefix?: string }>()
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
          >
            <template #item-leading="{ index }">
              <span
                v-if="prefix && index === 0"
                class="rounded-[4px] bg-tint px-[5px] py-0.5 text-[10px] font-bold text-primary"
                aria-hidden="true"
                data-breadcrumb-prefix
              >{{ prefix }}</span>
            </template>
          </UBreadcrumb>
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
