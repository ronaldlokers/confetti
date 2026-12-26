<script setup lang="ts">
import type { ProjectSummaryResponse } from '~~/shared/contracts/project'

const { t, locale } = useI18n()
useSeoMeta({ title: () => t('projects.list.title') })
const { data: projects, error } = await useFetch<ProjectSummaryResponse[]>('/api/v1/projects', {
  default: () => []
})

// Same key as the layout, so archiving or restoring elsewhere updates this list.
const { data: archived } = await useFetch<ProjectSummaryResponse[]>('/api/v1/projects', {
  key: 'archived-projects',
  query: { archived: true },
  default: () => []
})
const showArchived = ref(false)
const { pending: restoring, setArchived } = useProjectArchive()
// Restoring the last archived project removes the toggle.
watch(() => archived.value.length, (count) => {
  if (!count) showArchived.value = false
})

// Ignored while typing and with modifiers; each page decides what C does.
const shortcuts = useCharacterShortcut('c', () => {
  void navigateTo('/projects/new')
})

const timeZone = useTimeZone()

// Projects you own come first; the rest were shared with you. Headings only help when there are both.
const groups = computed(() => [
  { key: 'own', label: 'projects.list.own', projects: projects.value.filter(project => project.role === 'owner') },
  { key: 'shared', label: 'projects.list.shared', projects: projects.value.filter(project => project.role !== 'owner') }
].filter(group => group.projects.length))

const isEmpty = (project: ProjectSummaryResponse) => !project.openIssues && !project.doneIssues && !project.epics
const issueTotal = (project: ProjectSummaryResponse) => project.openIssues + project.doneIssues
const donePercent = (project: ProjectSummaryResponse) =>
  Math.round(project.doneIssues / issueTotal(project) * 100) || 0
// The design's 13px buttons: 34px tall plus a 1px border.
const buttonClass = 'h-9 gap-1.5 px-3 text-[13px] font-medium'
const outlineClass = `${buttonClass} bg-elevated text-primary ring-default hover:bg-accented`
const buttonUi = { leadingIcon: 'size-[15px]' }
const tileSize = (prefix: string) => prefix.length <= 2 ? 'text-sm' : prefix.length === 3 ? 'text-[13px]' : 'text-[11px]'
</script>

<template>
  <AppPage :breadcrumb="[{ label: $t('projects.list.title') }]">
    <template
      v-if="projects.length || archived.length"
      #actions
    >
      <UButton
        v-if="archived.length"
        color="neutral"
        variant="outline"
        icon="i-tabler-archive"
        :aria-pressed="showArchived"
        data-show-archived
        @click="showArchived = !showArchived"
      >
        {{ $t(showArchived ? 'projects.archive.hide' : 'projects.archive.show') }}
      </UButton>
      <UButton
        to="/projects/new"
        icon="i-tabler-plus"
        :aria-keyshortcuts="shortcuts ? 'C' : undefined"
        data-new-project
      >
        {{ $t('projects.list.new') }}
        <UKbd
          v-if="shortcuts"
          value="C"
          variant="onPrimary"
          class="hidden sm:inline-flex"
          aria-hidden="true"
        />
      </UButton>
    </template>
    <div class="mx-auto flex w-full max-w-[1120px] flex-col text-sm/normal gap-6 px-4 pt-6 pb-16 sm:px-8 sm:pt-8">
      <div class="flex flex-wrap items-end justify-between gap-4">
        <div class="flex flex-col gap-1">
          <h1 class="text-[28px]/9 font-semibold tracking-[-0.02em] text-highlighted">
            {{ $t('projects.list.title') }}
          </h1>
          <p
            v-if="projects.length"
            class="text-muted"
          >
            {{ $t('projects.list.summary', projects.length) }}
          </p>
        </div>
      </div>

      <UAlert
        v-if="error"
        color="error"
        :description="$t('projects.list.error')"
        role="alert"
      />

      <template v-else-if="projects.length">
        <section
          v-for="group in groups"
          :key="group.key"
          class="flex flex-col gap-3"
          :aria-labelledby="groups.length > 1 ? `projects-${group.key}` : undefined"
          :data-project-group="group.key"
        >
          <h2
            v-if="groups.length > 1"
            :id="`projects-${group.key}`"
            class="text-base font-semibold text-highlighted"
          >
            {{ $t(group.label) }}
            <span class="font-normal text-dimmed">· {{ $t('projects.list.count', group.projects.length) }}</span>
          </h2>
          <ul class="flex flex-col gap-3">
            <li
              v-for="project in group.projects"
              :key="project.id"
              class="flex flex-col gap-4 rounded-xl border border-default bg-elevated px-5"
              :class="isEmpty(project) ? 'py-4' : 'py-5'"
              :data-project="project.prefix"
            >
              <div class="flex flex-wrap items-center gap-4">
                <div
                  aria-hidden="true"
                  class="grid size-11 shrink-0 place-items-center rounded-[10px] font-bold"
                  :class="[tileSize(project.prefix), isEmpty(project) ? 'bg-accented text-muted' : 'bg-tint text-primary']"
                >
                  {{ project.prefix }}
                </div>
                <div class="flex min-w-0 flex-[1_1_15rem] flex-col gap-0.5">
                  <NuxtLink
                    :to="`/projects/${project.id}`"
                    class="w-fit text-[17px] font-semibold text-highlighted"
                  >
                    {{ project.name }}
                    <span class="sr-only">{{ project.prefix }}</span>
                  </NuxtLink>
                  <UBadge
                    v-if="project.role !== 'owner'"
                    :label="$t(`projects.roles.${project.role}`)"
                    color="neutral"
                    variant="subtle"
                    size="sm"
                    class="w-fit"
                    data-project-role
                  />
                  <span class="text-[13px] text-muted">
                    <template v-if="isEmpty(project)">{{ $t('projects.list.noCards') }}</template>
                    <template v-else>
                      {{ $t('projects.list.issues', issueTotal(project)) }} · {{ $t('projects.list.epics', project.epics) }} · {{ $t('projects.list.updated', { date: formatDate(project.lastActivityAt, locale, timeZone) }) }}
                    </template>
                  </span>
                  <span
                    v-if="project.role !== 'owner'"
                    class="inline-flex items-center gap-1.5 text-[13px] text-muted"
                    data-shared-by
                  >
                    {{ $t('projects.list.sharedBy') }}
                    <UAvatar
                      :text="initials(project.owner.name)"
                      alt=""
                      aria-hidden="true"
                      class="size-5 flex-none"
                      :style="{ background: avatarGradient(project.owner.name) }"
                      :ui="{ fallback: 'text-[9px] font-semibold text-on-solid' }"
                    />
                    {{ project.owner.name }}
                  </span>
                </div>
                <UButton
                  v-if="isEmpty(project) && project.role !== 'viewer'"
                  :to="`/projects/${project.id}/backlog`"
                  icon="i-tabler-plus"
                  color="neutral"
                  variant="outline"
                  :class="outlineClass"
                  :ui="buttonUi"
                >
                  {{ $t('projects.list.createFirstCard') }}
                </UButton>
                <dl
                  v-else-if="!isEmpty(project)"
                  class="flex flex-wrap gap-7"
                >
                  <div class="flex flex-col">
                    <dt class="text-xs/normal text-dimmed">
                      {{ $t('projects.list.open') }}
                    </dt>
                    <dd class="text-xl/[30px] font-semibold text-highlighted">
                      {{ project.openIssues }}
                    </dd>
                  </div>
                  <div class="flex flex-col">
                    <dt class="text-xs/normal text-dimmed">
                      {{ $t('projects.list.inProgress') }}
                    </dt>
                    <dd class="text-xl/[30px] font-semibold text-progress">
                      {{ project.inProgressIssues }}
                    </dd>
                  </div>
                  <div class="flex flex-col">
                    <dt class="text-xs/normal text-dimmed">
                      {{ $t('projects.list.done') }}
                    </dt>
                    <dd class="text-xl/[30px] font-semibold text-highlighted">
                      {{ project.doneIssues }}
                    </dd>
                  </div>
                  <div class="flex flex-col">
                    <dt class="text-xs/normal text-dimmed">
                      {{ $t('projects.list.epicsStat') }}
                    </dt>
                    <dd class="text-xl/[30px] font-semibold text-highlighted">
                      {{ project.epics }}
                    </dd>
                  </div>
                </dl>
              </div>

              <template v-if="!isEmpty(project)">
                <div class="flex flex-col gap-1.5">
                  <div
                    class="h-1.5 overflow-hidden rounded-[3px] bg-track"
                    role="img"
                    :aria-label="$t('projects.list.progress', { done: project.doneIssues, total: issueTotal(project) })"
                  >
                    <div
                      class="h-full bg-button"
                      :style="{ width: `${donePercent(project)}%` }"
                    />
                  </div>
                  <div class="flex flex-wrap justify-between gap-2 text-[13px]">
                    <NuxtLink
                      v-if="project.inProgressCard"
                      :to="`/cards/${project.inProgressCard.key}`"
                      class="inline-flex min-w-0 items-center gap-2 text-highlighted"
                    >
                      <span
                        class="inline-flex h-[22px] shrink-0 items-center gap-1.5 rounded-full px-2 text-xs font-medium whitespace-nowrap"
                        :class="STATUS_PILL.in_progress"
                      >
                        <CardStatusIcon
                          status="in_progress"
                          class="!size-3"
                        />
                        {{ $t('projects.list.inProgress') }}
                      </span>
                      <CardKey :card-key="project.inProgressCard.key" />
                      <span class="truncate">{{ project.inProgressCard.title }}</span>
                    </NuxtLink>
                    <span
                      v-else
                      aria-hidden="true"
                    />
                    <span class="text-dimmed">{{ $t('projects.list.progressPercent', { percent: donePercent(project) }) }}</span>
                  </div>
                </div>
                <nav
                  class="flex flex-wrap gap-2 border-t border-default pt-3.5"
                  :aria-label="$t('projects.list.views', { name: project.name })"
                >
                  <UButton
                    :to="`/projects/${project.id}`"
                    color="neutral"
                    variant="outline"
                    :class="outlineClass"
                  >
                    {{ $t('projects.detail.overview') }}
                  </UButton>
                  <UButton
                    :to="`/projects/${project.id}/backlog`"
                    color="neutral"
                    variant="outline"
                    :class="outlineClass"
                  >
                    {{ $t('projects.detail.backlog') }}
                  </UButton>
                  <UButton
                    :to="`/projects/${project.id}/board`"
                    color="neutral"
                    variant="outline"
                    :class="outlineClass"
                  >
                    {{ $t('projects.detail.board') }}
                  </UButton>
                  <UButton
                    :to="`/projects/${project.id}/epics`"
                    color="neutral"
                    variant="outline"
                    :class="outlineClass"
                  >
                    {{ $t('projects.epics.title') }}
                  </UButton>
                </nav>
              </template>
            </li>
          </ul>
        </section>
        <i18n-t
          v-if="shortcuts"
          keypath="projects.list.jumpHint"
          tag="p"
          class="flex items-center gap-1.5 text-[13px] text-dimmed"
        >
          <template #shortcut>
            <UKbd value="J" />
          </template>
        </i18n-t>
      </template>

      <div
        v-else-if="!archived.length"
        class="flex flex-col items-center gap-1 rounded-xl border border-default bg-elevated px-6 py-14 text-center"
      >
        <div
          aria-hidden="true"
          class="mb-3 grid size-11 place-items-center rounded-[10px] bg-tint text-primary"
        >
          <UIcon
            name="i-tabler-folder-plus"
            class="size-5"
          />
        </div>
        <h2 class="text-lg font-semibold text-highlighted">
          {{ $t('projects.list.emptyTitle') }}
        </h2>
        <p class="text-sm text-muted">
          {{ $t('projects.list.emptyDescription') }}
        </p>
        <UButton
          to="/projects/new"
          icon="i-tabler-plus"
          :class="`${buttonClass} mt-4`"
          :ui="buttonUi"
        >
          {{ $t('projects.create.submit') }}
        </UButton>
      </div>

      <section
        v-if="showArchived && archived.length"
        class="flex flex-col gap-3"
        data-archived-projects
      >
        <h2 class="text-[13px] font-medium text-muted">
          {{ $t('projects.archive.section', archived.length) }}
        </h2>
        <ul class="flex flex-col gap-3">
          <li
            v-for="project in archived"
            :key="project.id"
            class="flex flex-wrap items-center gap-4 rounded-xl border border-dashed border-default px-5 py-4"
            :data-project="project.prefix"
          >
            <div
              aria-hidden="true"
              class="grid size-11 shrink-0 place-items-center rounded-[10px] bg-accented font-bold text-muted"
              :class="tileSize(project.prefix)"
            >
              {{ project.prefix }}
            </div>
            <div class="flex min-w-0 flex-[1_1_15rem] flex-col gap-0.5">
              <NuxtLink
                :to="`/projects/${project.id}`"
                class="w-fit text-[17px] font-semibold text-highlighted"
              >
                {{ project.name }}
                <span class="sr-only">{{ project.prefix }}</span>
              </NuxtLink>
              <span class="text-[13px] text-muted">
                {{ $t('projects.list.issues', issueTotal(project)) }} · {{ $t('projects.archive.archivedOn', { date: formatDate(project.archivedAt!, locale, timeZone) }) }}
              </span>
            </div>
            <UButton
              color="neutral"
              variant="outline"
              :class="outlineClass"
              :ui="buttonUi"
              :loading="restoring"
              :aria-label="$t('projects.archive.restoreOf', { name: project.name })"
              data-restore-project
              @click="setArchived(project, false)"
            >
              {{ $t('projects.archive.restore') }}
            </UButton>
          </li>
        </ul>
        <p class="text-[13px] text-dimmed">
          {{ $t('projects.archive.footnote') }}
        </p>
      </section>
    </div>
  </AppPage>
</template>
