<script setup lang="ts">
import type { BreadcrumbItem, ButtonProps } from '@nuxt/ui'

// `prefix` is the project key, shown as a small tile before the first crumb (the project name).
defineProps<{ breadcrumb: BreadcrumbItem[], prefix?: string }>()
const { t } = useI18n()
// Nuxt UI forwards attrs to the toggle button, but its prop type does not list aria-label.
const archived = useArchivedProject()
const role = useProjectRole()
const { locale } = useI18n()
const timeZone = useTimeZone()
const { pending, setArchived } = useProjectArchive()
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
          <UBadge
            v-if="role && role !== 'owner'"
            :label="$t(`projects.roles.${role}`)"
            :aria-label="$t('projects.roles.label', { role: $t(`projects.roles.${role}`) })"
            color="neutral"
            variant="subtle"
            data-project-role
          />
          <slot name="actions" />
        </template>
      </UDashboardNavbar>
    </template>
    <template #body>
      <div
        v-if="archived?.archivedAt"
        role="status"
        class="flex flex-wrap items-center gap-3 border-b border-default bg-elevated px-4 py-3 text-[13px] sm:px-8"
        data-project-archived
      >
        <UIcon
          name="i-tabler-archive"
          class="size-4 text-dimmed"
          aria-hidden="true"
        />
        <span class="min-w-0 flex-1">
          <b class="font-semibold text-highlighted">{{ $t('projects.archive.banner.title') }}</b>
          <span class="text-muted"> {{ $t('projects.archive.banner.description', { date: formatDate(archived.archivedAt, locale, timeZone) }) }}</span>
        </span>
        <UButton
          color="neutral"
          variant="outline"
          :loading="pending"
          data-project-restore
          @click="setArchived(archived, false)"
        >
          {{ $t('projects.archive.banner.restore') }}
        </UButton>
      </div>
      <slot />
    </template>
  </UDashboardPanel>
</template>
