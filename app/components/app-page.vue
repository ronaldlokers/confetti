<script setup lang="ts">
import type { BreadcrumbItem } from '@nuxt/ui'

// Every page draws the shell itself. From lg up: top bar and rail. Below lg the same parts wrap into two or three
// header rows, and the rail becomes the bottom bar. `crumbsInPage` adds a breadcrumb where the header cannot say where you are.
defineProps<{ breadcrumb: BreadcrumbItem[], crumbsInPage?: boolean }>()
const shell = useShell()
const archived = useArchivedProject()
const role = useProjectRole()
const { locale } = useI18n()
const timeZone = useTimeZone()
const { pending, setArchived } = useProjectArchive()
</script>

<template>
  <div class="flex min-h-0 min-w-0 flex-1 flex-col">
    <!-- One bar for both widths, so the page's actions exist once. -->
    <header class="flex-none">
      <UDashboardNavbar
        data-top-bar
        :toggle="false"
        :ui="{
          root: 'lg:gap-3 lg:ps-3 lg:pe-4 max-lg:h-auto max-lg:flex-wrap max-lg:gap-y-0 max-lg:px-2 max-lg:sm:px-2 max-lg:pb-1.5',
          left: 'max-lg:contents lg:flex-1 lg:self-stretch',
          right: 'gap-1.5 max-lg:contents'
        }"
      >
        <template #leading>
          <ShellTopBarBrand :title="breadcrumb[0]?.label" />
          <!-- Ends the first header row on a phone. -->
          <span
            class="order-3 basis-full lg:hidden"
            aria-hidden="true"
          />
        </template>
        <template #right>
          <UBadge
            v-if="role && role !== 'owner'"
            :label="$t(`projects.roles.${role}`)"
            :aria-label="$t('projects.roles.label', { role: $t(`projects.roles.${role}`) })"
            color="neutral"
            variant="subtle"
            class="max-lg:order-6"
            data-project-role
          />
          <div
            class="lg:contents max-lg:order-7 max-lg:ms-auto max-lg:flex max-lg:items-center max-lg:gap-1.5"
            data-page-actions
          >
            <slot name="actions" />
          </div>
          <ShellTopBarTools />
        </template>
      </UDashboardNavbar>
    </header>
    <div class="flex min-h-0 flex-1 max-lg:flex-col">
      <ShellRail
        v-if="shell.project"
        class="max-lg:order-last"
      />
      <main class="flex min-h-0 min-w-0 flex-1">
        <UDashboardPanel
          :ui="{ root: 'min-h-0', body: 'gap-0 p-0 sm:gap-0 sm:p-0' }"
        >
          <template #body>
            <div
              v-if="crumbsInPage"
              class="px-4 pt-4 lg:px-6"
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
