<script setup lang="ts">
import type { BreadcrumbItem, ButtonProps } from '@nuxt/ui'

// `prefix` is the project key, shown as a small tile before the first crumb (the project name). From lg up the top
// bar replaces the breadcrumb; `crumbsInPage` keeps it, inside the page, where the bar cannot say where you are.
defineProps<{ breadcrumb: BreadcrumbItem[], prefix?: string, crumbsInPage?: boolean }>()
const shell = useShell()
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
  <div class="flex min-h-0 min-w-0 flex-1 flex-col">
    <!-- One bar for both widths, so the page's actions exist once. -->
    <header class="flex-none">
      <UDashboardNavbar
        :toggle="toggle"
        :ui="{ root: 'lg:gap-3 lg:ps-3 lg:pe-4', left: 'lg:flex-1 lg:self-stretch', right: 'gap-1.5' }"
      >
        <template #leading>
          <UBreadcrumb
            :items="breadcrumb"
            color="neutral"
            separator-icon="i-tabler-slash"
            class="lg:hidden"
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
          <ShellTopBarBrand :title="breadcrumb[0]?.label" />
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
          <div
            class="contents"
            data-page-actions
          >
            <slot name="actions" />
          </div>
          <ShellTopBarTools />
        </template>
      </UDashboardNavbar>
    </header>
    <div class="flex min-h-0 flex-1">
      <ShellRail
        v-if="shell.project"
        class="max-lg:hidden"
      />
      <main class="flex min-w-0 flex-1">
        <UDashboardPanel
          :ui="{ root: 'min-h-0', body: 'gap-0 p-0 sm:gap-0 sm:p-0' }"
        >
          <template #body>
            <div
              v-if="crumbsInPage"
              class="px-6 pt-4 max-lg:hidden"
            >
              <UBreadcrumb
                :items="breadcrumb"
                color="neutral"
                separator-icon="i-tabler-slash"
                :ui="{ separatorIcon: 'size-4 text-dimmed' }"
                data-page-breadcrumb
              />
            </div>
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
      </main>
    </div>
  </div>
</template>
