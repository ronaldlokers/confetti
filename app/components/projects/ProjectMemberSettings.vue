<script setup lang="ts">
import { PROJECT_MEMBER_ROLES, type ProjectMemberRole } from '#shared/constants/project'
import type { MemberListResponse, MemberResponse, PersonListResponse } from '#shared/contracts/member'

// Owners add people, change roles and remove people; everyone else sees who is in the project and may leave. The server
// checks every change; the last Owner is protected there too, this page only explains it.
const props = defineProps<{ projectId: string, role: ProjectMemberRole }>()
const { t } = useI18n()
const toast = useToast()
const isOwner = computed(() => props.role === 'owner')
const base = `/api/v1/projects/${props.projectId}/members`
const { data: list, refresh } = await useFetch<MemberListResponse>(base)
const members = computed(() => list.value?.items ?? [])
const owners = computed(() => members.value.filter(member => member.role === 'owner').length)
const roleItems = computed(() => PROJECT_MEMBER_ROLES.toReversed().map(value => ({
  value,
  label: t(`projects.members.roles.${value}`),
  description: t(`projects.members.roleDescriptions.${value}`)
})))
// Menus follow the mockup: raised panel, tinted selected row, role menus wide enough for each description.
const menuUi = {
  content: 'rounded-[10px] border border-default bg-accented p-1 shadow-lg ring-0',
  item: 'rounded-md px-2.5 py-2 text-[13px] data-highlighted:bg-elevated data-[state=checked]:bg-(--cf-tint)',
  itemLabel: 'font-semibold',
  itemDescription: 'text-xs text-muted',
  itemTrailingIcon: 'text-primary'
}
// The closed controls are the mockup's flat buttons: surface fill, thin border, 13px medium text.
const buttonUi = {
  base: 'rounded-lg border border-default bg-elevated px-3 text-[13px] font-medium text-default ring-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary data-[state=open]:border-primary data-[state=open]:shadow-[0_0_0_3px_var(--cf-tint)]',
  trailingIcon: 'size-3 text-default'
}
const roleUi = {
  ...menuUi,
  ...buttonUi,
  content: `${menuUi.content} w-70 min-w-70`,
  item: `${menuUi.item} items-start gap-2.5`,
  itemTrailing: 'order-first mt-0.5 flex size-3.5 flex-none items-center justify-center',
  itemTrailingIcon: 'size-3.5 text-primary',
  itemDescription: `${menuUi.itemDescription} whitespace-normal overflow-visible text-clip`
}
const peopleUi = {
  ...menuUi,
  base: 'h-[38px] rounded-lg border border-default bg-default text-sm ring-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
  content: `${menuUi.content} min-w-90`,
  item: `${menuUi.item} items-center gap-2.5`
}
// The last Owner cannot leave, be removed or get a lower role.
const protectedOwner = (member: MemberResponse) => member.role === 'owner' && owners.value <= 1

const failed = () => toast.add({ title: t('projects.members.error'), description: t('projects.members.errorDescription'), color: 'error' })
const statusOf = (error: unknown) => (error as { statusCode?: number })?.statusCode

// Adding: the dropdown searches on the server while typing; picking an account and a role gives access at once.
type Person = { value: string, label: string, description: string }
const search = ref('')
const picked = ref<Person>()
const newRole = ref<ProjectMemberRole>('member')
const people = ref<Person[]>([])
const searching = ref(false)
const searched = ref('')
const adding = ref(false)
const addError = ref<string>()
let lookup = 0
let timer: ReturnType<typeof setTimeout> | undefined

// Wait for a pause in typing, so a name does not cost a search per letter.
watch(search, (value) => {
  clearTimeout(timer)
  const ticket = ++lookup
  addError.value = undefined
  const term = value.trim()
  if (term.length < 2 || picked.value?.label === term) {
    people.value = []
    searched.value = ''
    searching.value = false
    return
  }
  searching.value = true
  timer = setTimeout(() => find(term, ticket), 250)
})
onBeforeUnmount(() => clearTimeout(timer))

async function find(term: string, ticket: number) {
  try {
    const found = await $fetch<PersonListResponse>(`/api/v1/projects/${props.projectId}/people`, { query: { q: term } })
    if (ticket !== lookup) return
    people.value = found.items.map(person => ({
      value: person.userId,
      label: person.name,
      description: person.sharedProject ? t('projects.members.inProject', { email: person.email, project: person.sharedProject }) : person.email
    }))
    searched.value = term
  } catch (error) {
    if (ticket !== lookup) return
    people.value = []
    addError.value = statusOf(error) === 429 ? t('projects.members.tooManySearches') : t('projects.members.searchError')
  } finally {
    if (ticket === lookup) searching.value = false
  }
}

async function add() {
  if (!picked.value || adding.value) {
    if (!picked.value) addError.value = t('projects.members.pickPerson')
    return
  }
  adding.value = true
  const person = picked.value
  try {
    await $fetch(base, { method: 'POST', body: { userId: person.value, role: newRole.value } })
    toast.add({ title: t('projects.members.added', { name: person.label }), color: 'success' })
    picked.value = undefined
    search.value = ''
    people.value = []
    searched.value = ''
    newRole.value = 'member'
    await refresh()
  } catch (error) {
    if (statusOf(error) === 409) {
      addError.value = t('projects.members.alreadyIn', { name: person.label })
      await refresh()
    } else failed()
  } finally {
    adding.value = false
  }
}

async function changeRole(member: MemberResponse, role: ProjectMemberRole) {
  if (role === member.role) return
  try {
    await $fetch(`${base}/${member.userId}`, { method: 'PATCH', body: { role } })
    toast.add({ title: t('projects.members.roleSaved', { name: member.name, role: t(`projects.members.roles.${role}`) }), color: 'success' })
  } catch {
    failed()
  }
  await refresh()
}

// Removing and leaving ask first.
const confirming = ref<MemberResponse>()
const removing = ref(false)
const confirmOpen = computed({
  get: () => !!confirming.value,
  set: (open) => {
    if (!open && !removing.value) confirming.value = undefined
  }
})

async function remove() {
  const member = confirming.value
  if (!member || removing.value) return
  removing.value = true
  try {
    await $fetch(`${base}/${member.userId}`, { method: 'DELETE' })
    if (member.you) {
      // Access ended with that request, so this project is gone for them.
      toast.add({ title: t('projects.members.left'), color: 'success' })
      await refreshNuxtData('sidebar-projects')
      await navigateTo('/')
      return
    }
    toast.add({ title: t('projects.members.removed', { name: member.name }), color: 'success' })
    confirming.value = undefined
  } catch (error) {
    if (statusOf(error) !== 409) failed()
    confirming.value = undefined
  } finally {
    removing.value = false
  }
  await refresh()
}
</script>

<template>
  <div class="flex flex-col gap-6">
    <form
      v-if="isOwner"
      :aria-label="$t('projects.members.addPeople')"
      class="flex flex-wrap items-end gap-3 rounded-xl border border-default bg-elevated p-4"
      data-member-add
      novalidate
      @submit.prevent="add"
    >
      <UFormField
        :label="$t('projects.members.addPeople')"
        :error="addError"
        class="min-w-60 flex-[1_1_260px]"
      >
        <UInputMenu
          v-model="picked"
          v-model:search-term="search"
          :items="people"
          :loading="searching"
          :placeholder="$t('projects.members.placeholder')"
          :aria-label="$t('projects.members.addPeople')"
          aria-describedby="member-add-hint"
          :ui="peopleUi"
          variant="none"
          ignore-filter
          open-on-focus
          trailing-icon=""
          class="w-full"
          data-member-search
        >
          <template #item-leading="{ item }">
            <span
              aria-hidden="true"
              class="grid size-6.5 flex-none place-items-center rounded-full text-[11px] font-semibold text-white"
              :style="{ background: avatarGradient(item.label) }"
            >{{ initials(item.label) }}</span>
          </template>
          <template #content-bottom>
            <div
              class="flex items-center gap-2.5 px-2.5 py-2 text-[13px]"
              data-member-not-listed
            >
              <span
                aria-hidden="true"
                class="grid size-6.5 flex-none place-items-center rounded-full bg-elevated text-muted"
              ><UIcon
                name="i-tabler-mail"
                class="size-3.5"
              /></span>
              <span class="flex flex-col">
                <span class="font-semibold">{{ $t('projects.members.notListed') }}</span>
                <span class="text-xs text-muted">{{ $t('projects.members.notListedHint') }}</span>
              </span>
            </div>
          </template>
          <template #empty>
            <div
              v-if="searched && !searching"
              class="flex flex-col items-start gap-2 p-1 text-left"
              data-member-empty
            >
              <span>{{ $t('projects.members.nobody', { term: searched }) }}</span>
              <!-- Invite links come with their own card; the offer is here so the page already tells people about them. -->
              <UButton
                color="neutral"
                variant="outline"
                size="sm"
                icon="i-tabler-link"
                disabled
                :aria-describedby="'invite-soon'"
              >
                {{ $t('projects.members.createInvite') }}
              </UButton>
              <span
                id="invite-soon"
                class="text-xs text-muted"
              >{{ $t('projects.members.inviteSoon') }}</span>
            </div>
            <span v-else>{{ $t('projects.members.typeToSearch') }}</span>
          </template>
        </UInputMenu>
      </UFormField>
      <UFormField :label="$t('projects.members.role')">
        <USelect
          v-model="newRole"
          :items="roleItems"
          :ui="{ ...roleUi, base: `${roleUi.base} h-[38px]` }"
          variant="none"
          class="min-w-30"
          data-member-new-role
        />
      </UFormField>
      <UButton
        type="submit"
        icon="i-tabler-user-plus"
        :loading="adding"
        data-member-add-submit
      >
        {{ $t('projects.members.add') }}
        <UKbd variant="onPrimary">
          ↵
        </UKbd>
      </UButton>
      <p
        id="member-add-hint"
        class="basis-full text-xs text-dimmed"
      >
        {{ $t('projects.members.addHint') }}
      </p>
    </form>

    <p
      v-else
      class="flex items-start gap-2.5 rounded-xl border border-default bg-elevated px-3.5 py-3 text-[13px] text-muted"
      data-member-note
    >
      <UIcon
        name="i-tabler-info-circle"
        class="mt-px size-4 shrink-0"
      />
      <span>{{ $t('projects.members.notOwner', { role: $t(`projects.members.roles.${role}`) }) }}</span>
    </p>

    <section
      aria-labelledby="members-heading"
      class="rounded-xl border border-default bg-elevated"
    >
      <h3
        id="members-heading"
        class="flex items-center gap-2 px-4 py-3 text-[13px] font-semibold"
      >
        {{ $t('projects.members.people') }}
        <span class="font-normal text-dimmed">· {{ members.length }}</span>
      </h3>
      <ul data-member-list>
        <li
          v-for="member in members"
          :key="member.userId"
          class="flex flex-wrap items-center gap-3 border-t border-default px-4 py-2.5"
          :data-member-row="member.userId"
        >
          <span
            aria-hidden="true"
            class="grid size-8 flex-none place-items-center rounded-full text-xs font-semibold text-white"
            :style="{ background: avatarGradient(member.name) }"
          >{{ initials(member.name) }}</span>
          <span class="flex min-w-0 flex-[1_1_220px] flex-col">
            <span class="flex flex-wrap items-center gap-2 text-sm font-semibold">
              <span data-member-name>{{ member.name }}</span>
              <span
                v-if="member.you"
                class="text-xs font-normal text-dimmed"
              >{{ $t('projects.members.you') }}</span>
            </span>
            <span
              v-if="member.email"
              class="truncate text-xs text-dimmed"
              data-member-email
            >{{ member.email }}</span>
          </span>
          <span class="flex items-center gap-1.5">
            <USelect
              v-if="isOwner"
              :model-value="member.role"
              :items="roleItems"
              :disabled="protectedOwner(member)"
              :aria-label="$t('projects.members.roleOf', { name: member.name })"
              :aria-describedby="protectedOwner(member) ? `last-owner-${member.userId}` : undefined"
              :ui="{ ...roleUi, base: `${roleUi.base} h-[34px]` }"
              variant="none"
              class="min-w-30"
              data-member-role
              @update:model-value="changeRole(member, $event as ProjectMemberRole)"
            />
            <UBadge
              v-else
              color="neutral"
              variant="subtle"
              data-member-role-label
            >
              {{ $t(`projects.members.roles.${member.role}`) }}
            </UBadge>
            <UButton
              v-if="member.you"
              color="error"
              variant="ghost"
              icon="i-tabler-logout"
              :disabled="protectedOwner(member)"
              data-member-leave
              @click="confirming = member"
            >
              {{ $t('projects.members.leave') }}
            </UButton>
            <UButton
              v-else-if="isOwner"
              color="neutral"
              variant="ghost"
              icon="i-tabler-user-minus"
              :disabled="protectedOwner(member)"
              :aria-label="$t('projects.members.removeNamed', { name: member.name })"
              data-member-remove
              @click="confirming = member"
            >
              {{ $t('projects.members.remove') }}
            </UButton>
          </span>
          <p
            v-if="isOwner && protectedOwner(member)"
            :id="`last-owner-${member.userId}`"
            class="flex basis-full items-center gap-1.5 pl-11 text-xs text-dimmed"
            data-member-last-owner
          >
            <UIcon
              name="i-tabler-lock"
              class="size-3.5"
            />
            {{ member.you ? $t('projects.members.lastOwnerYou') : $t('projects.members.lastOwner', { name: member.name }) }}
          </p>
        </li>
      </ul>
    </section>

    <p
      v-if="isOwner"
      class="flex items-center gap-1.5 text-[13px] text-muted"
      data-member-footer
    >
      <UIcon
        name="i-tabler-link"
        class="size-3.5"
      />
      {{ $t('projects.members.noAccount') }}
    </p>

    <UModal
      v-model:open="confirmOpen"
      :title="confirming?.you ? $t('projects.members.leaveTitle') : $t('projects.members.removeTitle', { name: confirming?.name })"
      :description="confirming?.you ? $t('projects.members.leaveDescription') : $t('projects.members.removeDescription')"
      :dismissible="!removing"
    >
      <template #body>
        <div class="flex justify-end gap-2">
          <UButton
            color="neutral"
            variant="ghost"
            :disabled="removing"
            @click="confirming = undefined"
          >
            {{ $t('projects.members.cancel') }}
          </UButton>
          <UButton
            color="error"
            :loading="removing"
            data-member-confirm
            @click="remove"
          >
            {{ confirming?.you ? $t('projects.members.leave') : $t('projects.members.remove') }}
          </UButton>
        </div>
      </template>
    </UModal>
  </div>
</template>
