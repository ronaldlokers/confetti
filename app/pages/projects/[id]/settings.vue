<script setup lang="ts">
import { roleAllows, type ProjectMemberRole } from '#shared/constants/project'
import { updateProjectSchema, type ProjectDetailResponse } from '#shared/contracts/project'

const route = useRoute()
const { t } = useI18n()
const toast = useToast()
const projectId = String(route.params.id)
// Non-owners get a 404 from this endpoint, the same as for the other project pages.
const { data: project, error } = await useFetch<ProjectDetailResponse>(`/api/v1/projects/${projectId}`)

if (error.value) {
  throw createError({
    statusCode: error.value.statusCode === 404 ? 404 : 500,
    statusMessage: error.value.statusCode === 404 ? 'Project not found' : 'Unable to load project'
  })
}

if (!project.value) throw createError({ statusCode: 404, statusMessage: 'Project not found' })

// Viewers only see the members; Members also manage labels. The server checks every change.
const role = project.value.role

// Reactive, so the breadcrumb and title follow a rename.
const currentProject = reactive({ id: project.value.id, name: project.value.name, prefix: project.value.prefix })

// The sidebar and command menu read this cache (key set in the default layout).
const { data: sidebar } = useNuxtData<ProjectDetailResponse[]>('sidebar-projects')
const name = ref(currentProject.name)
const pending = ref(false)
const submitted = ref(false)
// The same rules as creating a project; this only picks the message.
const nameError = computed(() => {
  if (updateProjectSchema.shape.name.safeParse(name.value).success) return undefined
  return t(name.value.trim() ? 'projects.settings.nameTooLong' : 'projects.settings.nameRequired')
})
const unchanged = computed(() => name.value.trim() === currentProject.name)

async function saveName() {
  submitted.value = true
  if (nameError.value || unchanged.value || pending.value) return
  pending.value = true
  try {
    const saved = await $fetch<ProjectDetailResponse>(`/api/v1/projects/${currentProject.id}`, { method: 'PATCH', body: { name: name.value } })
    currentProject.name = saved.name
    name.value = saved.name
    submitted.value = false
    // Rename in place so the sidebar and command menu do not wait for a reload.
    sidebar.value = sidebar.value?.map(item => item.id === saved.id ? { ...item, name: saved.name } : item)
    toast.add({ title: t('projects.settings.nameSaved'), color: 'success' })
  } catch {
    toast.add({ title: t('projects.settings.nameError'), description: t('projects.settings.nameErrorDescription'), color: 'error' })
  } finally {
    pending.value = false
  }
}

const connectors = await useConnectors('project')

// One entry per tab. The tab lives in `?tab=`.
const tabs = computed(() => [
  { value: 'general', label: t('projects.settings.general'), minimum: 'owner' },
  { value: 'board', label: t('projects.settings.board'), minimum: 'owner' },
  { value: 'statuses', label: t('projects.settings.statuses'), minimum: 'owner' },
  { value: 'types', label: t('projects.settings.types'), minimum: 'owner' },
  { value: 'fields', label: t('projects.settings.fields'), minimum: 'owner' },
  { value: 'labels', label: t('projects.settings.labels'), minimum: 'member' },
  { value: 'members', label: t('projects.settings.members'), minimum: 'viewer' },
  { value: 'invites', label: t('projects.settings.invites'), minimum: 'owner' },
  { value: 'agents', label: t('projects.settings.agents'), minimum: 'owner' },
  ...connectors.value.map(connector => ({ value: `connector-${connector.id}`, label: connector.name, minimum: 'viewer' }))
].filter(entry => roleAllows(role, entry.minimum as ProjectMemberRole)))
const tab = computed(() => tabs.value.find(entry => entry.value === route.query.tab)?.value ?? tabs.value[0]!.value)
const connector = computed(() => connectors.value.find(item => tab.value === `connector-${item.id}`))
const breadcrumb = computed(() => [
  { label: currentProject.name, to: `/projects/${currentProject.id}` },
  { label: t('projects.detail.settings'), to: `/projects/${currentProject.id}/settings` },
  { label: tabs.value.find(entry => entry.value === tab.value)!.label }
])

useSeoMeta({ title: () => `${t('projects.detail.settings')} · ${currentProject.name}` })
</script>

<template>
  <AppPage
    :breadcrumb="breadcrumb"
  >
    <div class="mx-auto grid w-full max-w-[1080px] gap-6 px-4 py-6 sm:px-6 lg:grid-cols-[180px_minmax(0,1fr)] lg:gap-8 lg:py-9">
      <SectionNav
        :label="$t('projects.settings.tabs')"
        :items="tabs.map(entry => ({ label: entry.label, to: { query: { tab: entry.value } }, current: tab === entry.value }))"
      />
      <fieldset
        :disabled="!!project?.archivedAt"
        class="flex min-w-0 flex-col gap-6"
      >
        <template v-if="tab === 'general'">
          <div class="flex flex-col gap-1">
            <h1 class="text-[22px] font-semibold">
              {{ $t('projects.settings.general') }}
            </h1>
            <p class="text-[13px] text-muted">
              {{ $t('projects.settings.generalDescription') }}
            </p>
          </div>
          <form
            class="flex flex-col gap-5 rounded-xl border border-default bg-elevated p-5"
            novalidate
            data-settings-general
            @submit.prevent="saveName"
          >
            <div class="flex flex-col gap-1.5">
              <label
                for="settings-name"
                class="text-[13px] font-medium"
              >{{ $t('projects.settings.name') }}</label>
              <input
                id="settings-name"
                v-model="name"
                maxlength="200"
                autocomplete="off"
                :aria-invalid="submitted && !!nameError"
                aria-describedby="settings-name-error"
                class="h-[38px] max-w-80 rounded-lg border bg-default px-2.5 text-sm font-normal text-highlighted aria-invalid:border-error"
                :class="submitted && nameError ? 'border-error' : 'border-default'"
                data-settings-name
              >
              <span
                id="settings-name-error"
                role="alert"
                class="text-xs font-normal text-error empty:hidden"
                data-settings-name-error
              >{{ submitted ? nameError : '' }}</span>
            </div>
            <div class="flex flex-col gap-1.5">
              <label
                for="settings-prefix"
                class="text-[13px] font-medium"
              >{{ $t('projects.settings.prefix') }}</label>
              <input
                id="settings-prefix"
                :value="currentProject.prefix"
                readonly
                aria-describedby="settings-prefix-reason"
                class="h-[38px] max-w-80 rounded-lg border border-dashed border-default bg-transparent px-2.5 text-sm font-normal text-dimmed"
                data-settings-prefix
              >
              <span
                id="settings-prefix-reason"
                class="text-xs font-normal text-dimmed"
              >{{ $t('projects.settings.prefixReason') }}</span>
            </div>
            <div class="flex flex-wrap justify-end gap-2">
              <UButton
                type="submit"
                :loading="pending"
                :disabled="unchanged || pending"
                data-settings-name-save
              >
                {{ $t('projects.settings.save') }}
              </UButton>
            </div>
          </form>
          <ProjectsProjectArchive
            v-if="!project?.archivedAt"
            :project="currentProject"
          />
        </template>
        <template v-else-if="tab === 'board'">
          <div class="flex flex-col gap-1">
            <h1 class="text-[22px] font-semibold">
              {{ $t('projects.settings.board') }}
            </h1>
            <p class="text-[13px] text-muted">
              {{ $t('projects.settings.boardDescription') }}
            </p>
          </div>
          <ProjectsProjectBoardSettings :project-id="currentProject.id" />
        </template>
        <template v-else-if="tab === 'statuses'">
          <div class="flex flex-col gap-1">
            <h1 class="text-[22px] font-semibold">
              {{ $t('projects.settings.statuses') }}
            </h1>
            <p class="text-[13px] text-muted">
              {{ $t('projects.settings.statusesDescription') }}
            </p>
            <p class="flex items-center gap-1.5 text-xs text-dimmed">
              <UIcon
                name="i-tabler-lock"
                class="size-3.5"
              />
              {{ $t('projects.settings.statusesOwnerOnly') }}
            </p>
          </div>
          <ProjectsProjectStatusSettings :project-id="currentProject.id" />
        </template>
        <ProjectsProjectCardTypeSettings
          v-else-if="tab === 'types'"
          :project-id="currentProject.id"
        />
        <template v-else-if="tab === 'fields'">
          <div class="flex flex-col gap-1">
            <h1 class="text-[22px] font-semibold">
              {{ $t('projects.settings.fields') }}
            </h1>
            <p class="text-[13px] text-muted">
              {{ $t('projects.settings.fieldsDescription') }}
            </p>
            <p class="flex items-center gap-1.5 text-xs text-dimmed">
              <UIcon
                name="i-tabler-lock"
                class="size-3.5"
              />
              {{ $t('projects.settings.fieldsOwnerOnly') }}
            </p>
          </div>
          <ProjectsProjectCustomFieldSettings :project-id="currentProject.id" />
        </template>
        <template v-else-if="tab === 'labels'">
          <div class="flex flex-col gap-1">
            <h1 class="text-[22px] font-semibold">
              {{ $t('projects.settings.labels') }}
            </h1>
            <p class="text-[13px] text-muted">
              {{ $t('projects.settings.labelsDescription') }}
            </p>
          </div>
          <ProjectsProjectLabelSettings :project-id="currentProject.id" />
        </template>
        <template v-else-if="tab === 'members'">
          <div class="flex flex-col gap-1">
            <h1 class="text-[22px] font-semibold">
              {{ $t('projects.settings.members') }}
            </h1>
            <p class="text-[13px] text-muted">
              {{ $t('projects.settings.membersDescription') }}
            </p>
          </div>
          <ProjectsProjectMemberSettings
            :project-id="currentProject.id"
            :role="role"
          />
        </template>
        <template v-else-if="tab === 'invites'">
          <div class="flex flex-col gap-1">
            <h1 class="text-[22px] font-semibold">
              {{ $t('projects.settings.invites') }}
            </h1>
            <p class="text-[13px] text-muted">
              {{ $t('projects.settings.invitesDescription') }}
            </p>
            <p class="flex items-center gap-1.5 text-xs text-dimmed">
              <UIcon
                name="i-tabler-lock"
                class="size-3.5"
              />
              {{ $t('projects.settings.invitesOwnerOnly') }}
            </p>
          </div>
          <ProjectsProjectInviteSettings :project-id="currentProject.id" />
        </template>
        <template v-else-if="tab === 'agents'">
          <div class="flex flex-col gap-1">
            <h1 class="text-[22px] font-semibold">
              {{ $t('projects.settings.agents') }}
            </h1>
            <p class="text-[13px] text-muted">
              {{ $t('projects.settings.agentsDescription') }}
              <ApiReferenceLink />
            </p>
            <p class="flex items-center gap-1.5 text-xs text-dimmed">
              <UIcon
                name="i-tabler-lock"
                class="size-3.5"
              />
              {{ $t('projects.settings.agentsOwnerOnly') }}
            </p>
          </div>
          <ProjectsProjectAgentSettings :project-id="currentProject.id" />
        </template>
        <ConnectorsConnectorPage
          v-else-if="connector"
          :key="connector.id"
          :connector="connector"
          :base-url="`/api/v1/projects/${currentProject.id}/connectors/${connector.id}`"
        />
      </fieldset>
    </div>
  </AppPage>
</template>
