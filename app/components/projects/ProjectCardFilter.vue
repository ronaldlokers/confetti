<script setup lang="ts">
import type { CardStatus } from '#shared/constants/card'
import type { CardAssignee } from '#shared/contracts/card'
import type { KindFilter } from '~/composables/useCardFilters'

// `statuses`: the status filter, on the backlog only (it holds no done cards; the board's columns are statuses).
// `sections`: the section filter, on the table only.
// `assignees`: the people on the loaded cards, the assignee filter's list for Viewers (who cannot load the assignable ones).
const props = defineProps<{ projectId: string, statuses?: CardStatus[], assignees?: CardAssignee[], noArchived?: boolean, sections?: { key: string, name: string }[] }>()
const {
  ids, epicKeys, statuses: selectedStatuses, kinds, assignees: selectedAssignees, sections: selectedSections, me, archived, count, labels, epics, status, people,
  refresh, toggle, toggleEpic, toggleStatus, toggleKind, toggleAssignee, toggleSection, toggleArchived
} = useCardFilters(props.projectId)
const { t } = useI18n()
// Archived labels only while still assigned (or selected): an unused one filters nothing.
const options = computed(() => labels.value.filter(label => !label.archived || label.cardCount > 0 || ids.value.includes(label.id)))
const open = ref(false)
const kindValues: KindFilter[] = ['story', 'bug', 'unspecified']
// One group's popover open at a time; all close with the menu.
const group = ref<string>()
const groupOpen = (name: string) => computed({
  get: () => group.value === name,
  set: (value) => {
    group.value = value ? name : group.value === name ? undefined : group.value
  }
})
const assigneeOpen = groupOpen('assignee')
const epicOpen = groupOpen('epic')
const kindOpen = groupOpen('kind')
const statusOpen = groupOpen('status')
const sectionOpen = groupOpen('section')
const search = ref('')
watch(open, (isOpen) => {
  group.value = undefined
  search.value = ''
  if (isOpen) void refresh()
})

const known = computed(() => people(props.assignees ?? []))
const shown = (name: string) => name.toLocaleLowerCase().includes(search.value.trim().toLocaleLowerCase())
const others = computed(() => [...known.value.values()].filter(person => person.id !== me.value?.id && shown(person.name)))
const assigneeGroups = computed(() => [
  { key: 'people', label: t('cards.assignees.people'), items: others.value.filter(person => !person.agent) },
  { key: 'agents', label: t('cards.assignees.agents'), items: others.value.filter(person => person.agent) }
].filter(item => item.items.length))
const assigneeName = (value: string) => value === 'unassigned'
  ? t('cards.assignees.none')
  : value === 'me' ? t('cards.filters.me') : known.value.get(value)?.name ?? t('cards.filters.formerMember')
const any = (values: unknown[]) => values.length ? String(values.length) : t('cards.filters.any')
</script>

<template>
  <UPopover
    v-model:open="open"
    :content="{ align: 'start', side: 'bottom', sideOffset: 6, collisionPadding: 12 }"
    :ui="{ content: 'w-64 max-w-[calc(100vw-1.5rem)] max-h-(--reka-popover-content-available-height) overflow-y-auto p-1.5 bg-elevated rounded-[10px] shadow-md' }"
  >
    <UButton
      icon="i-tabler-filter"
      color="neutral"
      variant="outline"
      class="h-11 shrink-0 rounded-[9px] text-[13px] text-highlighted md:h-[34px]"
      :class="count && 'border-primary bg-tint ring-primary'"
      :aria-label="count ? $t('cards.filters.buttonActive', count) : undefined"
      data-label-filter
    >
      <span class="max-md:sr-only">{{ $t('cards.filters.button') }}</span>
      <span
        v-if="count"
        class="inline-grid h-4.5 min-w-4.5 place-items-center rounded-full bg-primary px-1 text-[11px] font-semibold text-inverted tabular-nums"
        aria-hidden="true"
        data-label-filter-count
      >{{ count }}</span>
    </UButton>
    <template #content>
      <fieldset
        class="m-0 flex flex-col border-0 p-0"
        data-label-filter-menu
      >
        <legend class="px-2 pt-1 pb-1.5 text-[11px] font-semibold tracking-wide text-dimmed uppercase">
          {{ $t('cards.filters.labels') }}
        </legend>
        <p
          v-if="status === 'error'"
          class="px-2 py-1.5 text-[13px] text-error"
        >
          {{ $t('cards.labels.loadError') }}
        </p>
        <p
          v-else-if="status !== 'pending' && !options.length"
          class="px-2 py-1.5 text-[13px] text-muted"
        >
          {{ $t('cards.filters.noLabels') }}
        </p>
        <label
          v-for="label in options"
          :key="label.id"
          class="flex min-h-8 cursor-pointer items-center gap-2.5 rounded-md px-2 text-[13px] text-highlighted hover:bg-tint has-focus-visible:outline-2 has-focus-visible:outline-primary"
          :data-label-filter-option="label.name"
        >
          <input
            type="checkbox"
            class="size-3.5 accent-(--ui-primary)"
            :checked="ids.includes(label.id)"
            @change="toggle(label.id)"
          >
          <span
            class="size-2.5 shrink-0 rounded-xs"
            :class="label.archived && 'border-[1.5px]'"
            :style="label.archived ? { borderColor: `var(--swatch-${label.color})` } : { backgroundColor: `var(--swatch-${label.color})` }"
            aria-hidden="true"
          />
          <span class="min-w-0 flex-1 truncate">{{ label.name }}</span>
          <span
            v-if="label.archived"
            class="text-xs text-dimmed"
          >{{ $t('cards.filters.archived') }}</span>
        </label>
      </fieldset>
      <div class="mt-1 flex flex-col border-t border-default pt-1">
        <ProjectsProjectFilterGroup
          v-model:open="assigneeOpen"
          :label="$t('cards.filters.assignee')"
          :summary="selectedAssignees.length ? selectedAssignees.map(assigneeName).join(', ') : $t('cards.filters.any')"
          :active="selectedAssignees.length > 0"
          data-assignee-filter
        >
          <UInput
            v-model="search"
            icon="i-tabler-search"
            :placeholder="$t('cards.filters.findAssignee')"
            :aria-label="$t('cards.filters.findAssignee')"
            class="m-0.5 mb-1"
            autofocus
            data-assignee-filter-search
          />
          <label
            v-if="shown($t('cards.assignees.none'))"
            class="flex min-h-8 cursor-pointer items-center gap-2.5 rounded-md px-2 text-[13px] text-highlighted hover:bg-tint has-focus-visible:outline-2 has-focus-visible:outline-primary"
            data-assignee-filter-option="unassigned"
          >
            <input
              type="checkbox"
              class="size-3.5 accent-(--ui-primary)"
              :checked="selectedAssignees.includes('unassigned')"
              @change="toggleAssignee('unassigned')"
            >
            <UAvatar
              icon="i-tabler-user"
              alt=""
              aria-hidden="true"
              class="size-6 flex-none border border-dashed border-(--ui-text-dimmed) bg-transparent text-dimmed"
            />
            <span class="min-w-0 flex-1 truncate">{{ $t('cards.assignees.none') }}</span>
          </label>
          <label
            v-if="me && (shown($t('cards.filters.me')) || shown(me.name))"
            class="flex min-h-8 cursor-pointer items-center gap-2.5 rounded-md px-2 text-[13px] text-highlighted hover:bg-tint has-focus-visible:outline-2 has-focus-visible:outline-primary"
            data-assignee-filter-option="me"
          >
            <input
              type="checkbox"
              class="size-3.5 accent-(--ui-primary)"
              :checked="selectedAssignees.includes('me')"
              @change="toggleAssignee('me')"
            >
            <CardAssigneeAvatar :person="{ ...me, agent: false }" />
            <span class="min-w-0 flex-1 truncate">{{ $t('cards.filters.me') }} <span class="text-muted">({{ me.name }})</span></span>
          </label>
          <template
            v-for="item in assigneeGroups"
            :key="item.key"
          >
            <span class="px-2 pt-2 pb-1 text-[11px] font-semibold tracking-wide text-dimmed uppercase">{{ item.label }}</span>
            <label
              v-for="person in item.items"
              :key="person.id"
              class="flex min-h-8 cursor-pointer items-center gap-2.5 rounded-md px-2 text-[13px] text-highlighted hover:bg-tint has-focus-visible:outline-2 has-focus-visible:outline-primary"
              :data-assignee-filter-option="person.name"
            >
              <input
                type="checkbox"
                class="size-3.5 accent-(--ui-primary)"
                :checked="selectedAssignees.includes(person.id)"
                @change="toggleAssignee(person.id)"
              >
              <CardAssigneeAvatar :person="person" />
              <span class="min-w-0 flex-1 truncate">{{ person.agent ? $t('cards.assignees.agentName', { name: person.name }) : person.name }}</span>
            </label>
          </template>
          <p class="px-2 pt-1.5 pb-1 text-[11px] leading-4 text-muted">
            {{ $t('cards.filters.assigneeNote') }}
          </p>
        </ProjectsProjectFilterGroup>
        <ProjectsProjectFilterGroup
          v-model:open="epicOpen"
          :label="$t('cards.filters.epic')"
          :summary="any(epicKeys)"
          :active="epicKeys.length > 0"
          data-epic-filter
        >
          <p
            v-if="!epics.length"
            class="px-2 py-1.5 text-[13px] text-muted"
          >
            {{ $t('cards.filters.noEpics') }}
          </p>
          <label
            v-for="epic in epics"
            :key="epic.key"
            class="flex min-h-8 cursor-pointer items-center gap-2.5 rounded-md px-2 text-[13px] text-highlighted hover:bg-tint has-focus-visible:outline-2 has-focus-visible:outline-primary"
            :data-epic-filter-option="epic.key"
          >
            <input
              type="checkbox"
              class="size-3.5 accent-(--ui-primary)"
              :checked="epicKeys.includes(epic.key)"
              @change="toggleEpic(epic.key)"
            >
            <span class="min-w-0 flex-1 truncate">{{ epic.title }}</span>
          </label>
        </ProjectsProjectFilterGroup>
        <ProjectsProjectFilterGroup
          v-model:open="kindOpen"
          :label="$t('cards.filters.kind')"
          :summary="any(kinds)"
          :active="kinds.length > 0"
          data-kind-filter
        >
          <label
            v-for="value in kindValues"
            :key="value"
            class="flex min-h-8 cursor-pointer items-center gap-2.5 rounded-md px-2 text-[13px] text-highlighted hover:bg-tint has-focus-visible:outline-2 has-focus-visible:outline-primary"
            :data-kind-filter-option="value"
          >
            <input
              type="checkbox"
              class="size-3.5 accent-(--ui-primary)"
              :checked="kinds.includes(value)"
              @change="toggleKind(value)"
            >
            <CardKindIcon :kind="value === 'unspecified' ? null : value" />
            <span class="min-w-0 flex-1 truncate">{{ $t(`cards.kind.${value}`) }}</span>
          </label>
        </ProjectsProjectFilterGroup>
        <ProjectsProjectFilterGroup
          v-if="props.statuses"
          v-model:open="statusOpen"
          :label="$t('cards.filters.status')"
          :summary="any(selectedStatuses)"
          :active="selectedStatuses.length > 0"
          data-status-filter
        >
          <label
            v-for="value in props.statuses"
            :key="value"
            class="flex min-h-8 cursor-pointer items-center gap-2.5 rounded-md px-2 text-[13px] text-highlighted hover:bg-tint has-focus-visible:outline-2 has-focus-visible:outline-primary"
            :data-status-filter-option="value"
          >
            <input
              type="checkbox"
              class="size-3.5 accent-(--ui-primary)"
              :checked="selectedStatuses.includes(value)"
              @change="toggleStatus(value)"
            >
            <CardStatusIcon :status="value" />
            <span class="min-w-0 flex-1 truncate">{{ $t(`cards.detail.status.${value}`) }}</span>
          </label>
        </ProjectsProjectFilterGroup>
        <ProjectsProjectFilterGroup
          v-if="props.sections"
          v-model:open="sectionOpen"
          :label="$t('cards.filters.section')"
          :summary="any(selectedSections)"
          :active="selectedSections.length > 0"
          data-section-filter
        >
          <label
            v-for="section in props.sections"
            :key="section.key"
            class="flex min-h-8 cursor-pointer items-center gap-2.5 rounded-md px-2 text-[13px] text-highlighted hover:bg-tint has-focus-visible:outline-2 has-focus-visible:outline-primary"
            :data-section-filter-option="section.name"
          >
            <input
              type="checkbox"
              class="size-3.5 accent-(--ui-primary)"
              :checked="selectedSections.includes(section.key)"
              @change="toggleSection(section.key)"
            >
            <span class="min-w-0 flex-1 truncate">{{ section.name }}</span>
          </label>
        </ProjectsProjectFilterGroup>
      </div>
      <ProjectsProjectFieldFilters
        v-model:open="group"
        :project-id="props.projectId"
      />
      <!-- Backlog only, with the status filter: the archived issues in place of the sections. -->
      <label
        v-if="props.statuses && !props.noArchived"
        class="mt-1 flex min-h-8 cursor-pointer items-center gap-2.5 rounded-md border-t border-default px-2 pt-1 text-[13px] text-highlighted hover:bg-tint has-focus-visible:outline-2 has-focus-visible:outline-primary"
        data-archived-filter
      >
        <input
          type="checkbox"
          class="size-3.5 accent-(--ui-primary)"
          :checked="archived"
          @change="toggleArchived()"
        >
        <UIcon
          name="i-tabler-archive"
          class="size-3.5 text-dimmed"
          aria-hidden="true"
        />
        <span class="min-w-0 flex-1 truncate">{{ $t('cards.filters.archivedCards') }}</span>
      </label>
    </template>
  </UPopover>
</template>
