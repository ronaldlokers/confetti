<script setup lang="ts">
import type { AssignableListResponse, AssignablePerson, CardDetailResponse } from '#shared/contracts/card'
import { authClient } from '~~/lib/auth-client'
import { useProjectStore } from '~/stores/project'

const props = defineProps<{ card: CardDetailResponse, readOnly?: boolean, stacked?: boolean }>()
const { t } = useI18n()
const toast = useToast()
const store = useProjectStore()
const { canManage } = useProjectAccess()
const open = ref(false)
const announcement = ref('')
// Shown at once while the change is saved, so the checkboxes follow the clicks.
const pending = ref<string[]>()
let saving = Promise.resolve()

const shortcuts = useCharacterShortcut('a', () => {
  if (!props.readOnly) open.value = true
})
useCharacterShortcut('i', () => {
  if (!props.readOnly) void toggleMe()
})

const session = await authClient.useSession(useFetch)
const me = computed(() => session.data.value?.user.id)

const { data, error, execute } = useLazyFetch<AssignableListResponse>(
  () => `/api/v1/projects/${props.card.project.id}/assignees`,
  { server: false, immediate: false }
)
// A fresh list on every opening: people and agents come and go.
watch(open, (isOpen) => {
  if (isOpen) void execute()
})

const assigned = computed(() => props.card.assignees.map(person => person.id))
const selected = computed(() => pending.value ?? assigned.value)
const items = computed(() => {
  const all = data.value?.items ?? []
  // Nuxt UI takes a heading as an item without an id, which breaks the typing of `value-key`: the headings are cast as people.
  const heading = (label: string) => ({ type: 'label', label }) as unknown as AssignablePerson
  return [
    [heading(t('cards.assignees.people')), ...all.filter(person => !person.agent)],
    [heading(t('cards.assignees.agents')), ...all.filter(person => person.agent)]
  ].filter(group => group.length > 1)
})
const names = computed(() => props.card.assignees.map(person => person.name).join(', '))

function change(ids: string[]) {
  const before = new Set(selected.value)
  const added = data.value?.items.find(person => ids.includes(person.id) && !before.has(person.id))
  const removed = props.card.assignees.find(person => before.has(person.id) && !ids.includes(person.id))
  pending.value = ids
  // One request after the other, so quick clicks never overwrite each other.
  saving = saving.then(async () => {
    try {
      await store.updateCard(props.card.key, { assigneeIds: ids })
      if (added) announcement.value = t('cards.assignees.added', { name: added.name })
      else if (removed) announcement.value = t('cards.assignees.removed', { name: removed.name })
    } catch {
      toast.add({ title: t('cards.assignees.saveError'), color: 'error' })
    }
    if (pending.value === ids) pending.value = undefined
  })
  return saving
}

const toggleMe = () => me.value
  ? change(selected.value.includes(me.value) ? selected.value.filter(id => id !== me.value) : [...selected.value, me.value])
  : undefined
</script>

<template>
  <div class="contents">
    <!-- Top-aligned with the first assignee: the list can be several rows tall. -->
    <dt :class="['self-start pt-1.5 text-dimmed', stacked && 'md:pt-0']">
      {{ $t('cards.assignees.title') }}
    </dt>
    <dd
      data-card-assignees
      class="min-w-0"
    >
      <ul
        v-if="readOnly"
        class="flex flex-col gap-1.5"
        :aria-label="$t('cards.assignees.title')"
      >
        <li
          v-for="person in card.assignees"
          :key="person.id"
          class="flex min-w-0 items-center gap-2"
          data-card-assignee
        >
          <CardAssigneeAvatar :person="person" />
          <span class="truncate">{{ person.name }}</span>
          <AgentBadge v-if="person.agent" />
        </li>
        <li
          v-if="!card.assignees.length"
          class="text-muted"
        >
          {{ $t('cards.assignees.none') }}
        </li>
      </ul>
      <USelectMenu
        v-else
        v-model:open="open"
        :model-value="selected"
        :items="items"
        value-key="id"
        label-key="name"
        multiple
        :search-input="{ placeholder: $t('cards.assignees.search'), icon: 'i-tabler-search' }"
        :trailing-icon="false"
        :content="{ align: 'end' }"
        :ui="{ base: 'h-auto min-h-8 w-full py-1', content: 'min-w-72' }"
        variant="ghost"
        :aria-label="$t('cards.assignees.change', { key: card.key, names: names || $t('cards.assignees.none') })"
        :aria-keyshortcuts="shortcuts ? 'A' : undefined"
        class="cursor-pointer text-[13px] hover:bg-wash"
        data-card-assignees-trigger
        @update:model-value="change"
      >
        <span class="flex min-w-0 flex-col items-start gap-1.5">
          <span
            v-for="person in card.assignees"
            :key="person.id"
            class="flex min-w-0 items-center gap-2"
            data-card-assignee
          >
            <CardAssigneeAvatar :person="person" />
            <span class="truncate">{{ person.name }}</span>
            <AgentBadge v-if="person.agent" />
          </span>
          <span
            v-if="!card.assignees.length"
            class="flex items-center gap-2 text-muted"
          >
            <span class="grid size-6 place-items-center rounded-full border border-dashed border-accented">
              <UIcon
                name="i-tabler-user-plus"
                class="size-3.5"
                aria-hidden="true"
              />
            </span>
            {{ $t('cards.assignees.none') }}
          </span>
        </span>
        <template #content-top>
          <button
            v-if="me"
            type="button"
            class="flex min-h-9 w-full cursor-pointer items-center gap-2.5 border-b border-default px-3 text-start text-sm hover:bg-elevated focus-visible:outline-2 focus-visible:outline-primary"
            :aria-keyshortcuts="shortcuts ? 'I' : undefined"
            data-assign-me
            @click="toggleMe"
          >
            <UIcon
              :name="selected.includes(me) ? 'i-tabler-user-minus' : 'i-tabler-user-plus'"
              class="size-4 text-primary"
              aria-hidden="true"
            />
            <span class="flex-1">{{ $t(selected.includes(me) ? 'cards.assignees.unassignMe' : 'cards.assignees.assignMe') }}</span>
            <UKbd
              v-if="shortcuts"
              value="I"
              aria-hidden="true"
            />
          </button>
        </template>
        <template #item-leading="{ item }">
          <CardAssigneeAvatar :person="item" />
        </template>
        <template #item-label="{ item }">
          <span class="flex items-center gap-1.5">
            <span class="truncate">{{ item.name }}</span>
            <span
              v-if="item.id === me"
              class="text-xs text-dimmed"
            >{{ $t('cards.assignees.you') }}</span>
            <AgentBadge v-if="item.agent" />
          </span>
        </template>
        <template #item-trailing="{ item }">
          <span class="text-xs text-muted">{{ $t(`projects.roles.${item.role}`) }}</span>
        </template>
        <template #empty>
          {{ $t(error ? 'cards.assignees.loadError' : 'cards.assignees.noMatch') }}
        </template>
        <template #content-bottom>
          <p class="border-t border-default px-3 py-2 text-xs text-muted">
            <i18n-t keypath="cards.assignees.viewersNote">
              <template #members>
                <NuxtLink
                  v-if="canManage"
                  :to="`/projects/${card.project.id}/settings?tab=members`"
                  class="text-primary underline"
                >{{ $t('cards.assignees.manageMembers') }}</NuxtLink>
              </template>
            </i18n-t>
          </p>
        </template>
      </USelectMenu>
      <span
        class="sr-only"
        aria-live="polite"
        data-card-assignees-status
      >{{ announcement }}</span>
    </dd>
  </div>
</template>
