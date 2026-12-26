<script setup lang="ts">
import type { DropdownMenuItem } from '@nuxt/ui'

// `title` names a page outside a project, after the switcher.
const props = defineProps<{ title?: string }>()
const { t } = useI18n()
const route = useRoute()
const shell = useShell()

type ProjectItem = DropdownMenuItem & { prefix: string, current: boolean, archived: boolean }
const projectItem = (item: unknown) => item as ProjectItem

const items = computed<DropdownMenuItem[][]>(() => {
  const open = shell.project?.archivedAt ? [shell.project] : []
  return [
    [...shell.projects, ...open].map(project => ({
      label: project.name,
      to: `/projects/${project.id}`,
      slot: 'project' as const,
      prefix: project.prefix,
      current: project.id === shell.project?.id,
      archived: !!project.archivedAt
    })),
    [
      { label: t('navigation.allProjects'), icon: 'i-tabler-layout-grid', to: '/' },
      { label: t('navigation.newProject'), icon: 'i-tabler-plus', to: '/projects/new' }
    ]
  ].filter(group => group.length)
})
const switcherLabel = computed(() => shell.project?.name ?? t('navigation.allProjects'))
</script>

<template>
  <div class="flex min-w-0 items-center gap-1.5 self-stretch max-lg:contents">
    <NuxtLink
      to="/"
      class="flex h-11 flex-none items-center gap-3 rounded-md px-3 text-[19px] font-semibold tracking-[-0.02em] text-highlighted max-lg:order-1 max-lg:h-13 max-lg:flex-1 max-lg:gap-2.5 max-lg:px-2 max-lg:text-lg"
    >
      <img
        src="/brand/confetti-icon-128.png"
        alt=""
        width="30"
        height="30"
      >
      {{ $t('app.name') }}
    </NuxtLink>
    <span
      class="me-1.5 h-6 w-px flex-none bg-(--ui-border) max-lg:hidden"
      aria-hidden="true"
    />
    <UDropdownMenu
      :items="items"
      :content="{ align: 'start' }"
      :ui="{ content: 'w-65' }"
    >
      <UButton
        color="neutral"
        variant="ghost"
        trailing-icon="i-tabler-chevron-down"
        :aria-label="$t('navigation.switchProject', { name: shell.project ? `${shell.project.prefix} ${switcherLabel}` : switcherLabel })"
        class="min-w-0 gap-2 px-2 font-semibold max-lg:order-4 max-lg:h-11"
        data-project-switcher
      >
        <ProjectTile
          v-if="shell.project"
          :prefix="shell.project.prefix"
          current
        />
        <!-- The leading space keeps the key and the name two words in the text the button's name must contain. -->
        <span class="max-w-48 truncate">{{ ` ${switcherLabel}` }}</span>
      </UButton>
      <template #project-leading="{ item }">
        <ProjectTile
          :prefix="projectItem(item).prefix"
          :current="projectItem(item).current"
        />
      </template>
      <template #project-trailing="{ item }">
        <UIcon
          v-if="projectItem(item).archived"
          name="i-tabler-archive"
          class="size-4 text-dimmed"
        />
        <UIcon
          v-if="projectItem(item).current"
          name="i-tabler-check"
          class="size-4"
        />
      </template>
    </UDropdownMenu>
    <nav
      v-if="shell.tabs.length"
      :aria-label="$t('navigation.plan')"
      class="ms-2.5 flex self-stretch max-lg:order-8 max-lg:ms-0 max-lg:h-11 max-lg:basis-full"
    >
      <NuxtLink
        v-for="tab in shell.tabs"
        :key="tab.key"
        :to="tab.to"
        :aria-current="tab.active ? 'page' : undefined"
        class="relative flex items-center px-3 text-[13px] font-medium text-muted after:absolute after:inset-x-3 after:bottom-0 after:h-[3px] after:rounded-t-[3px] hover:text-highlighted aria-[current=page]:font-bold aria-[current=page]:text-highlighted aria-[current=page]:after:bg-primary"
      >
        {{ tab.label }}
      </NuxtLink>
    </nav>
    <template v-if="!shell.project && props.title && route.path !== '/'">
      <span
        class="text-dimmed max-lg:order-5"
        aria-hidden="true"
      >/</span>
      <span
        class="truncate px-1.5 font-semibold text-highlighted max-lg:order-5"
        data-page-title
      >{{ props.title }}</span>
    </template>
  </div>
</template>
