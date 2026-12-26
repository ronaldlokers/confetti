<script setup lang="ts">
import { AGENT_ROLES, AGENT_TOKEN_DAYS, type AgentCreatedResponse, type AgentListResponse, type AgentResponse, type AgentTokenResponse } from '#shared/contracts/agent'

// Owners add agents, change their role, regenerate their token and remove them; the settings page only shows this
// tab to Owners and the server checks every change.
const props = defineProps<{ projectId: string }>()
const { t, locale } = useI18n()
const toast = useToast()
const zone = useTimeZone()
const base = `/api/v1/projects/${props.projectId}/agents`
const { data: list, refresh } = await useFetch<AgentListResponse>(base)
const agents = computed(() => list.value?.items ?? [])

const failed = () => toast.add({ title: t('projects.agents.error'), description: t('projects.agents.errorDescription'), color: 'error' })
const roleItems = AGENT_ROLES.map(value => ({ value, label: t(`projects.members.roles.${value}`), description: t(`projects.members.roleDescriptions.${value}`) }))

// A token is shown once, after adding an agent or regenerating its token.
const shown = ref<{ title: string, secret: string }>()
const shownOpen = computed({
  get: () => !!shown.value,
  set: (open) => {
    if (!open) shown.value = undefined
  }
})

const expiryItems = AGENT_TOKEN_DAYS.map(value => ({ value, label: t('projects.invites.days', value) }))
const days = ref<(typeof AGENT_TOKEN_DAYS)[number]>(365)

const creating = ref(false)
const name = ref('')
const role = ref<(typeof AGENT_ROLES)[number]>('member')
const submitted = ref(false)
const pending = ref(false)
const nameError = computed(() => name.value.trim() ? undefined : t('projects.agents.nameRequired'))

function openCreate() {
  name.value = ''
  role.value = 'member'
  days.value = 365
  submitted.value = false
  creating.value = true
}
useCharacterShortcut('n', openCreate)

async function create() {
  submitted.value = true
  if (pending.value || nameError.value) return
  pending.value = true
  try {
    const created = await $fetch<AgentCreatedResponse>(base, { method: 'POST', body: { name: name.value, role: role.value, expiresInDays: days.value } })
    creating.value = false
    shown.value = { title: t('projects.agents.tokenAdded', { name: created.agent.name }), secret: created.secret }
    await refresh()
  } catch {
    failed()
  } finally {
    pending.value = false
  }
}

async function setRole(agent: AgentResponse, next: AgentResponse['role']) {
  if (next === agent.role) return
  try {
    await $fetch(`${base}/${agent.userId}`, { method: 'PATCH', body: { role: next } })
  } catch {
    failed()
  }
  await refresh()
}

async function copy() {
  try {
    await navigator.clipboard.writeText(shown.value!.secret)
    toast.add({ title: t('projects.agents.copied'), color: 'success' })
  } catch {
    toast.add({ title: t('projects.agents.copyFailed'), color: 'error' })
  }
}

// Regenerating and removing ask first.
const regenerating = ref<AgentResponse>()
const removing = ref<AgentResponse>()
const regenOpen = computed({
  get: () => !!regenerating.value,
  set: (open) => {
    if (!open) regenerating.value = undefined
  }
})
const removeOpen = computed({
  get: () => !!removing.value,
  set: (open) => {
    if (!open) removing.value = undefined
  }
})
const confirmPending = ref(false)

function askRegenerate(agent: AgentResponse) {
  days.value = 365
  regenerating.value = agent
}

async function regenerate() {
  const agent = regenerating.value
  if (!agent || confirmPending.value) return
  confirmPending.value = true
  try {
    const token = await $fetch<AgentTokenResponse>(`${base}/${agent.userId}/token`, { method: 'POST', body: { expiresInDays: days.value } })
    shown.value = { title: t('projects.agents.tokenNew', { name: agent.name }), secret: token.secret }
    await refresh()
  } catch {
    failed()
  } finally {
    confirmPending.value = false
    regenerating.value = undefined
  }
}

async function remove() {
  const agent = removing.value
  if (!agent || confirmPending.value) return
  confirmPending.value = true
  try {
    await $fetch(`${base}/${agent.userId}`, { method: 'DELETE' })
  } catch {
    failed()
  } finally {
    confirmPending.value = false
    removing.value = undefined
  }
  await refresh()
}
</script>

<template>
  <div class="flex flex-col gap-6">
    <div
      v-if="agents.length"
      class="flex flex-col gap-3"
    >
      <div class="flex justify-end">
        <UButton
          icon="i-tabler-plus"
          aria-keyshortcuts="N"
          aria-haspopup="dialog"
          data-agent-new
          @click="openCreate"
        >
          {{ $t('projects.agents.new') }}
          <UKbd variant="onPrimary">
            N
          </UKbd>
        </UButton>
      </div>
      <section
        class="rounded-xl border border-default bg-elevated"
        data-agent-list
      >
        <h3 class="flex items-center gap-2 px-4 py-3 text-[13px] font-semibold">
          {{ $t('projects.agents.listTitle') }} <span class="font-normal text-dimmed">· {{ agents.length }}</span>
        </h3>
        <div
          v-for="agent in agents"
          :key="agent.userId"
          class="flex flex-wrap items-center gap-3 border-t border-default px-4 py-3"
          :data-agent-row="agent.name"
        >
          <span
            class="grid size-8 flex-none place-items-center rounded-full bg-(--cf-tint) text-primary"
            aria-hidden="true"
          >
            <UIcon
              name="i-tabler-robot"
              class="size-[18px]"
            />
          </span>
          <span class="flex min-w-55 flex-1 flex-col gap-0.5">
            <span class="flex flex-wrap items-center gap-2 text-sm font-semibold text-highlighted">
              {{ agent.name }}
              <AgentBadge />
            </span>
            <span class="truncate text-xs text-dimmed">
              {{ agent.addedBy
                ? $t('projects.agents.addedBy', { name: agent.addedBy, date: formatDate(agent.createdAt, locale, zone) })
                : $t('projects.agents.addedBySomeone', { date: formatDate(agent.createdAt, locale, zone) }) }}
              ·
              {{ agent.tokenLastUsedAt
                ? $t('projects.agents.lastUsed', { date: formatDate(agent.tokenLastUsedAt, locale, zone) })
                : $t('projects.agents.neverUsed') }}
              <template v-if="agent.tokenExpiresAt">
                · {{ $t('projects.agents.tokenExpires', { date: formatDate(agent.tokenExpiresAt, locale, zone) }) }}
              </template>
            </span>
          </span>
          <span class="flex flex-wrap items-center gap-1.5">
            <USelect
              :model-value="agent.role"
              :items="roleItems.map(({ value, label }) => ({ value, label }))"
              :aria-label="$t('projects.agents.roleOf', { name: agent.name })"
              class="min-w-30"
              data-agent-role
              @update:model-value="setRole(agent, $event)"
            />
            <UButton
              color="neutral"
              variant="ghost"
              icon="i-tabler-refresh"
              :aria-label="$t('projects.agents.regenerateNamed', { name: agent.name })"
              data-agent-regenerate
              @click="askRegenerate(agent)"
            >
              {{ $t('projects.agents.regenerate') }}
            </UButton>
            <UButton
              color="error"
              variant="ghost"
              icon="i-tabler-trash"
              :aria-label="$t('projects.agents.removeNamed', { name: agent.name })"
              data-agent-remove
              @click="removing = agent"
            >
              {{ $t('projects.agents.remove') }}
            </UButton>
          </span>
        </div>
      </section>
      <p class="flex items-start gap-2.5 rounded-xl border border-default bg-elevated px-3.5 py-3 text-[13px] text-muted">
        <UIcon
          name="i-tabler-info-circle"
          class="mt-px size-4 flex-none"
        />
        {{ $t('projects.agents.note') }}
      </p>
    </div>

    <div
      v-else
      class="flex flex-col items-center gap-2.5 rounded-xl border border-dashed border-default px-6 py-12 text-center"
      data-agent-empty
    >
      <UIcon
        name="i-tabler-robot"
        class="size-7 text-dimmed"
      />
      <h2 class="text-[15px] font-semibold">
        {{ $t('projects.agents.emptyTitle') }}
      </h2>
      <p class="max-w-100 text-[13px] text-muted">
        {{ $t('projects.agents.emptyDescription') }}
      </p>
      <UButton
        icon="i-tabler-plus"
        aria-keyshortcuts="N"
        aria-haspopup="dialog"
        data-agent-new
        @click="openCreate"
      >
        {{ $t('projects.agents.new') }}
        <UKbd variant="onPrimary">
          N
        </UKbd>
      </UButton>
    </div>

    <UModal
      v-model:open="creating"
      :title="$t('projects.agents.new')"
      :dismissible="!pending"
      data-agent-create
    >
      <template #description>
        <span class="sr-only">{{ $t('projects.agents.addDescription') }}</span>
      </template>
      <template #body>
        <form
          class="flex flex-col gap-4"
          novalidate
          @submit.prevent="create"
        >
          <p class="text-sm text-muted">
            {{ $t('projects.agents.addDescription') }}
          </p>
          <UFormField
            :label="$t('projects.agents.name')"
            :hint="undefined"
            :error="submitted ? nameError : undefined"
          >
            <UInput
              v-model="name"
              maxlength="100"
              autocomplete="off"
              autofocus
              class="w-full"
              :ui="{ base: 'h-[38px]' }"
              data-agent-name
            />
            <template #help>
              {{ $t('projects.agents.nameHint') }}
            </template>
          </UFormField>
          <URadioGroup
            v-model="role"
            :legend="$t('projects.agents.role')"
            :items="roleItems"
            variant="card"
            data-agent-role-choice
          />
          <UFormField :label="$t('projects.invites.expiresAfter')">
            <USelect
              v-model="days"
              :items="expiryItems"
              class="w-full"
              :ui="{ base: 'h-[38px]' }"
              data-agent-expiry
            />
          </UFormField>
          <div class="flex justify-end gap-2">
            <UButton
              color="neutral"
              variant="ghost"
              type="button"
              @click="creating = false"
            >
              {{ $t('projects.agents.cancel') }}
              <UKbd>Esc</UKbd>
            </UButton>
            <UButton
              type="submit"
              :loading="pending"
              data-agent-create-submit
            >
              {{ $t('projects.agents.create') }}
              <UKbd variant="onPrimary">
                ↵
              </UKbd>
            </UButton>
          </div>
        </form>
      </template>
    </UModal>

    <UModal
      v-model:open="shownOpen"
      :title="shown?.title"
      :dismissible="false"
      data-agent-token
    >
      <template #description>
        <span class="sr-only">{{ $t('projects.agents.tokenDescription') }}</span>
      </template>
      <template #body>
        <div class="flex flex-col gap-4">
          <p class="text-sm text-muted">
            {{ $t('projects.agents.tokenDescription') }}
          </p>
          <div class="flex gap-2">
            <input
              :value="shown?.secret"
              readonly
              :aria-label="$t('projects.agents.tokenLabel')"
              class="h-[38px] min-w-0 flex-1 rounded-lg border border-default bg-default px-2.5 font-mono text-[13px]"
              data-agent-secret
              @focus="($event.target as HTMLInputElement).select()"
            >
            <UButton
              icon="i-tabler-copy"
              data-agent-copy
              @click="copy"
            >
              {{ $t('projects.agents.copy') }}
            </UButton>
          </div>
          <McpSetup
            v-if="shown"
            :secret="shown.secret"
          />
          <div class="flex justify-end">
            <UButton
              color="neutral"
              variant="outline"
              data-agent-saved
              @click="shown = undefined"
            >
              {{ $t('projects.agents.saved') }}
              <UKbd>Esc</UKbd>
            </UButton>
          </div>
        </div>
      </template>
    </UModal>

    <UModal
      v-model:open="regenOpen"
      :title="$t('projects.agents.regenTitle', { name: regenerating?.name ?? '' })"
      :dismissible="!confirmPending"
    >
      <template #description>
        <span class="sr-only">{{ $t('projects.agents.regenDescription') }}</span>
      </template>
      <template #body>
        <div class="flex flex-col gap-4">
          <p class="text-sm text-muted">
            {{ $t('projects.agents.regenDescription') }}
          </p>
          <UFormField :label="$t('projects.invites.expiresAfter')">
            <USelect
              v-model="days"
              :items="expiryItems"
              class="w-full"
              :ui="{ base: 'h-[38px]' }"
              data-agent-regenerate-expiry
            />
          </UFormField>
          <div class="flex justify-end gap-2">
            <UButton
              color="neutral"
              variant="ghost"
              @click="regenerating = undefined"
            >
              {{ $t('projects.agents.cancel') }}
              <UKbd>Esc</UKbd>
            </UButton>
            <UButton
              color="error"
              :loading="confirmPending"
              data-agent-regenerate-confirm
              @click="regenerate"
            >
              {{ $t('projects.agents.regenConfirm') }}
            </UButton>
          </div>
        </div>
      </template>
    </UModal>

    <UModal
      v-model:open="removeOpen"
      :title="$t('projects.agents.removeTitle', { name: removing?.name ?? '' })"
      :dismissible="!confirmPending"
    >
      <template #description>
        <span class="sr-only">{{ $t('projects.agents.removeDescription') }}</span>
      </template>
      <template #body>
        <div class="flex flex-col gap-4">
          <p class="text-sm text-muted">
            {{ $t('projects.agents.removeDescription') }}
          </p>
          <div class="flex justify-end gap-2">
            <UButton
              color="neutral"
              variant="ghost"
              @click="removing = undefined"
            >
              {{ $t('projects.agents.cancel') }}
              <UKbd>Esc</UKbd>
            </UButton>
            <UButton
              color="error"
              :loading="confirmPending"
              data-agent-remove-confirm
              @click="remove"
            >
              {{ $t('projects.agents.removeConfirm') }}
            </UButton>
          </div>
        </div>
      </template>
    </UModal>
  </div>
</template>
