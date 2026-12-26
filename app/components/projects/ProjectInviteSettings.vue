<script setup lang="ts">
import { INVITE_EXPIRY_DAYS, INVITE_MAX_USES, INVITE_ROLES, type InviteListResponse, type InviteResponse } from '#shared/contracts/invite'

// Owners create, copy and revoke links; the settings page only shows this tab to Owners and the server checks every change.
const props = defineProps<{ projectId: string }>()
const { t, locale } = useI18n()
const toast = useToast()
const zone = useTimeZone()
const base = `/api/v1/projects/${props.projectId}/invites`
const { data: list, refresh } = await useFetch<InviteListResponse>(base)
const invites = computed(() => list.value?.items ?? [])

const failed = () => toast.add({ title: t('projects.invites.error'), description: t('projects.invites.errorDescription'), color: 'error' })
const linkOf = (invite: InviteResponse) => `${window.location.origin}${invite.path}`

// Creating: single use and seven days are preselected.
const creating = ref(false)
const role = ref<(typeof INVITE_ROLES)[number]>('member')
const days = ref<(typeof INVITE_EXPIRY_DAYS)[number]>(7)
const several = ref(false)
const people = ref(5)
const pending = ref(false)
const created = ref<InviteResponse>()
const maxUses = computed(() => several.value ? people.value : 1)
const usesValid = computed(() => Number.isInteger(maxUses.value) && maxUses.value >= (several.value ? 2 : 1) && maxUses.value <= INVITE_MAX_USES)

const roleItems = INVITE_ROLES.map(value => ({ value, label: t(`projects.members.roles.${value}`), description: t(`projects.members.roleDescriptions.${value}`) }))
const expiryItems = INVITE_EXPIRY_DAYS.map(value => ({ value, label: t('projects.invites.days', value) }))

function openCreate() {
  role.value = 'member'
  days.value = 7
  several.value = false
  people.value = 5
  creating.value = true
}
useCharacterShortcut('n', openCreate)

async function create() {
  if (pending.value || !usesValid.value) return
  pending.value = true
  try {
    created.value = await $fetch<InviteResponse>(base, { method: 'POST', body: { role: role.value, expiresInDays: days.value, maxUses: maxUses.value } })
    creating.value = false
    await refresh()
  } catch {
    failed()
  } finally {
    pending.value = false
  }
}

async function copy(invite: InviteResponse) {
  try {
    await navigator.clipboard.writeText(linkOf(invite))
    toast.add({ title: t('projects.invites.copied'), color: 'success' })
  } catch {
    toast.add({ title: t('projects.invites.copyFailed'), color: 'error' })
  }
}

// Revoking asks first; the link stops working when the request returns.
const revoking = ref<InviteResponse>()
const revokeOpen = computed({
  get: () => !!revoking.value,
  set: (open) => {
    if (!open) revoking.value = undefined
  }
})
const revokePending = ref(false)
async function revoke() {
  const invite = revoking.value
  if (!invite || revokePending.value) return
  revokePending.value = true
  try {
    await $fetch(`${base}/${invite.id}`, { method: 'DELETE' })
    toast.add({ title: t('projects.invites.revoked'), color: 'success' })
  } catch {
    failed()
  } finally {
    revokePending.value = false
    revoking.value = undefined
  }
  await refresh()
}

const statusClass: Record<InviteResponse['status'], string> = {
  active: 'bg-success text-white',
  used: 'border border-default text-muted',
  expired: 'bg-warning/10 text-warning',
  revoked: 'border border-error text-error'
}
const dayMs = 86_400_000
const dayStart = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
// "in 7 days" for a link that still works.
function remaining(invite: InviteResponse) {
  const left = Math.round((dayStart(new Date(invite.expiresAt)) - dayStart(new Date())) / dayMs)
  return left <= 0 ? t('projects.invites.today') : left === 1 ? t('projects.invites.tomorrow') : t('projects.invites.inDays', left)
}
</script>

<template>
  <div class="flex flex-col gap-6">
    <div
      v-if="invites.length"
      class="flex flex-col gap-3"
    >
      <div class="flex justify-end">
        <UButton
          icon="i-tabler-plus"
          aria-keyshortcuts="N"
          aria-haspopup="dialog"
          data-invite-new
          @click="openCreate"
        >
          {{ $t('projects.invites.new') }}
          <UKbd variant="onPrimary">
            N
          </UKbd>
        </UButton>
      </div>
      <table
        class="w-full border-separate border-spacing-0 overflow-clip rounded-xl border border-default bg-elevated text-[13px]"
        data-invite-list
      >
        <thead>
          <tr class="text-left text-xs font-medium text-dimmed">
            <th class="border-b border-default px-3.5 py-2.5 font-medium">
              {{ $t('projects.invites.link') }}
            </th>
            <th class="border-b border-default px-3.5 py-2.5 font-medium">
              {{ $t('projects.invites.role') }}
            </th>
            <th class="border-b border-default px-3.5 py-2.5 font-medium">
              {{ $t('projects.invites.expires') }}
            </th>
            <th class="border-b border-default px-3.5 py-2.5 font-medium">
              {{ $t('projects.invites.uses') }}
            </th>
            <th class="border-b border-default px-3.5 py-2.5 font-medium">
              {{ $t('projects.invites.status') }}
            </th>
            <th class="border-b border-default px-3.5 py-2.5">
              <span class="sr-only">{{ $t('projects.invites.actions') }}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="invite in invites"
            :key="invite.id"
            class="group text-muted"
            :class="{ 'text-dimmed': invite.status !== 'active' }"
            :data-invite-row="invite.hint"
            :data-invite-status="invite.status"
          >
            <td class="border-b border-default px-3.5 py-3 group-last:border-b-0">
              <span
                class="font-mono text-[12.5px] text-highlighted"
                :class="{ 'text-dimmed line-through': invite.status !== 'active' }"
              >…/join/{{ invite.hint }}</span><br>
              <span class="text-xs text-dimmed">{{ $t('projects.invites.by', { name: invite.createdBy ?? $t('projects.invites.someone'), date: formatDate(invite.createdAt, locale, zone) }) }}</span>
            </td>
            <td class="border-b border-default px-3.5 py-3 group-last:border-b-0">
              <UBadge
                color="neutral"
                variant="subtle"
              >
                {{ $t(`projects.members.roles.${invite.role}`) }}
              </UBadge>
            </td>
            <td class="border-b border-default px-3.5 py-3 group-last:border-b-0">
              {{ formatDate(invite.expiresAt, locale, zone) }}
              <span
                v-if="invite.status === 'active'"
                class="text-xs text-dimmed"
              >· {{ remaining(invite) }}</span>
            </td>
            <td class="border-b border-default px-3.5 py-3 tabular-nums group-last:border-b-0">
              {{ $t('projects.invites.usesOf', { uses: invite.uses, max: invite.maxUses }) }}
            </td>
            <td class="border-b border-default px-3.5 py-3 group-last:border-b-0">
              <span
                class="inline-flex h-[22px] items-center rounded-full px-2 text-xs font-medium whitespace-nowrap"
                :class="statusClass[invite.status]"
              >{{ $t(`projects.invites.statuses.${invite.status}`) }}</span>
            </td>
            <td class="border-b border-default px-3.5 py-3 text-right whitespace-nowrap group-last:border-b-0">
              <template v-if="invite.status === 'active'">
                <UButton
                  color="neutral"
                  variant="ghost"
                  icon="i-tabler-copy"
                  :aria-label="$t('projects.invites.copyNamed', { hint: invite.hint })"
                  data-invite-copy
                  @click="copy(invite)"
                >
                  {{ $t('projects.invites.copy') }}
                </UButton>
                <UButton
                  color="error"
                  variant="ghost"
                  icon="i-tabler-ban"
                  :aria-label="$t('projects.invites.revokeNamed', { hint: invite.hint })"
                  data-invite-revoke
                  @click="revoking = invite"
                >
                  {{ $t('projects.invites.revoke') }}
                </UButton>
              </template>
            </td>
          </tr>
        </tbody>
      </table>
      <p class="text-[13px] text-dimmed">
        {{ $t('projects.invites.kept') }}
      </p>
    </div>

    <div
      v-else
      class="flex flex-col items-center gap-2.5 rounded-xl border border-dashed border-default px-6 py-12 text-center"
      data-invite-empty
    >
      <UIcon
        name="i-tabler-link"
        class="size-7 text-dimmed"
      />
      <h2 class="text-[15px] font-semibold">
        {{ $t('projects.invites.emptyTitle') }}
      </h2>
      <p class="max-w-95 text-[13px] text-muted">
        {{ $t('projects.invites.emptyDescription') }}
      </p>
      <UButton
        icon="i-tabler-plus"
        aria-keyshortcuts="N"
        aria-haspopup="dialog"
        data-invite-new
        @click="openCreate"
      >
        {{ $t('projects.invites.new') }}
        <UKbd variant="onPrimary">
          N
        </UKbd>
      </UButton>
    </div>

    <UModal
      v-model:open="creating"
      :title="$t('projects.invites.new')"
      :dismissible="!pending"
      data-invite-create
    >
      <template #description>
        <span class="sr-only">{{ $t('projects.invites.createDescription') }}</span>
      </template>
      <template #body>
        <form
          class="flex flex-col gap-4"
          novalidate
          @submit.prevent="create"
        >
          <URadioGroup
            v-model="role"
            :legend="$t('projects.invites.role')"
            :items="roleItems"
            variant="card"
            data-invite-role
          />
          <p class="-mt-2 text-xs text-dimmed">
            {{ $t('projects.invites.ownerHint') }}
          </p>
          <UFormField :label="$t('projects.invites.expiresAfter')">
            <USelect
              v-model="days"
              :items="expiryItems"
              class="w-full"
              :ui="{ base: 'h-[38px]' }"
              data-invite-expiry
            />
          </UFormField>
          <fieldset class="flex flex-col gap-2">
            <legend class="mb-2 text-[13px] font-medium">
              {{ $t('projects.invites.uses') }}
            </legend>
            <label class="flex cursor-pointer items-start gap-2.5 rounded-[10px] border border-default p-3 text-[13px] has-checked:border-primary has-checked:bg-(--cf-tint)">
              <input
                v-model="several"
                type="radio"
                name="uses"
                :value="false"
                class="mt-1 accent-primary"
                data-invite-single
              >
              <span>
                <b class="block font-semibold">{{ $t('projects.invites.single') }}</b>
                <span class="text-muted">{{ $t('projects.invites.singleDescription') }}</span>
              </span>
            </label>
            <label class="flex cursor-pointer items-center gap-2.5 rounded-[10px] border border-default p-3 text-[13px] has-checked:border-primary has-checked:bg-(--cf-tint)">
              <input
                v-model="several"
                type="radio"
                name="uses"
                :value="true"
                class="accent-primary"
                data-invite-several
              >
              <span class="flex-1">
                <b class="block font-semibold">{{ $t('projects.invites.several') }}</b>
                <span class="text-muted">{{ $t('projects.invites.severalDescription') }}</span>
              </span>
              <input
                v-model.number="people"
                type="number"
                min="2"
                :max="INVITE_MAX_USES"
                :disabled="!several"
                :aria-label="$t('projects.invites.maxUses')"
                :aria-invalid="several && !usesValid"
                class="h-[38px] w-19 rounded-lg border border-default bg-default px-2.5 text-sm aria-invalid:border-error disabled:opacity-50"
                data-invite-max-uses
              >
            </label>
            <p
              v-if="several && !usesValid"
              role="alert"
              class="text-xs text-error"
              data-invite-uses-error
            >
              {{ $t('projects.invites.usesInvalid', { max: INVITE_MAX_USES }) }}
            </p>
          </fieldset>
          <div class="flex justify-end gap-2">
            <UButton
              color="neutral"
              variant="ghost"
              :disabled="pending"
              @click="creating = false"
            >
              {{ $t('projects.members.cancel') }}
              <UKbd>Esc</UKbd>
            </UButton>
            <UButton
              type="submit"
              :loading="pending"
              :disabled="!usesValid"
              data-invite-submit
            >
              {{ $t('projects.invites.create') }}
              <UKbd variant="onPrimary">
                ↵
              </UKbd>
            </UButton>
          </div>
        </form>
      </template>
    </UModal>

    <UModal
      :open="!!created"
      :title="$t('projects.invites.readyTitle')"
      :description="created ? $t('projects.invites.readyDescription', { role: $t(`projects.members.roles.${created.role}`), date: formatDate(created.expiresAt, locale, zone), people: $t('projects.invites.people', created.maxUses) }) : ''"
      data-invite-ready
      @update:open="created = undefined"
    >
      <template #body>
        <div
          v-if="created"
          class="flex flex-col gap-3"
        >
          <form
            class="flex gap-2"
            @submit.prevent="copy(created)"
          >
            <input
              :value="linkOf(created)"
              readonly
              :aria-label="$t('projects.invites.linkLabel')"
              class="h-[38px] min-w-0 flex-1 rounded-lg border border-default bg-default px-2.5 font-mono text-[13px]"
              data-invite-link
              @focus="($event.target as HTMLInputElement).select()"
            >
            <UButton
              type="submit"
              icon="i-tabler-copy"
              data-invite-ready-copy
            >
              {{ $t('projects.invites.copy') }}
              <UKbd variant="onPrimary">
                ↵
              </UKbd>
            </UButton>
          </form>
          <p class="text-xs text-dimmed">
            {{ $t('projects.invites.copyAgain') }}
          </p>
          <div class="flex justify-end">
            <UButton
              color="neutral"
              variant="outline"
              data-invite-done
              @click="created = undefined"
            >
              {{ $t('projects.invites.done') }}
              <UKbd>Esc</UKbd>
            </UButton>
          </div>
        </div>
      </template>
    </UModal>

    <UModal
      v-model:open="revokeOpen"
      :title="$t('projects.invites.revokeTitle')"
      :description="revoking ? $t('projects.invites.revokeDescription', { hint: revoking.hint, people: $t('projects.invites.people', revoking.uses) }) : ''"
      :dismissible="!revokePending"
    >
      <template #body>
        <div class="flex justify-end gap-2">
          <UButton
            color="neutral"
            variant="ghost"
            :disabled="revokePending"
            @click="revoking = undefined"
          >
            {{ $t('projects.members.cancel') }}
            <UKbd>Esc</UKbd>
          </UButton>
          <UButton
            color="error"
            :loading="revokePending"
            data-invite-confirm
            @click="revoke"
          >
            {{ $t('projects.invites.revoke') }}
            <UKbd variant="onPrimary">
              ↵
            </UKbd>
          </UButton>
        </div>
      </template>
    </UModal>
  </div>
</template>
