<script setup lang="ts">
import type { DropdownMenuItem } from '@nuxt/ui'

import { UDrawer, UModal } from '#components'
import { allowsParent, CARD_TYPES } from '#shared/constants/card'
import type { CardDetailResponse, CardSummaryResponse } from '#shared/contracts/card'
import { useProjectStore } from '~/stores/project'

// The Type row of a card. A type of the same level applies at once; a dialog asks first when the card changes level
// (what is cleared, which parent) or its parent does not fit the new type.
const props = defineProps<{ card: CardDetailResponse, disabled?: boolean }>()
const { t } = useI18n()
const store = useProjectStore()
const toast = useToast()
const phone = useIsPhone()
const { all } = useMainCardTypes(props.card.project.id)
const api = `/api/v1/projects/${props.card.project.id}`
const { data: epics } = useLazyFetch<CardSummaryResponse[]>(`${api}/epics`, { server: false })
// ponytail: open issues only, so a finished issue cannot be picked as a new parent; search them all when asked for.
const { data: issues, execute: loadIssues } = useLazyFetch<CardSummaryResponse[]>(`${api}/cards`, { server: false, immediate: false })
if (props.card.type === 'task') onMounted(() => loadIssues())

const current = computed(() => all.value.find(type => type.id === props.card.cardType?.id))
const parentKey = computed(() => props.card.type === 'task' ? props.card.parentCardKey : props.card.epic?.key ?? null)
const childCount = computed(() => props.card.type === 'epic' ? props.card.issues.length : props.card.tasks.length)

const targetId = ref<string>()
const target = computed(() => all.value.find(type => type.id === targetId.value))
const open = ref(false)
const pending = ref(false)
const failure = ref<string>()
const NONE = 'none'
const parent = ref(NONE)

const levelChanged = computed(() => target.value?.level !== props.card.type)
const blocked = computed(() => levelChanged.value && childCount.value > 0)
const parents = computed(() => {
  const type = target.value
  if (!type || type.level === 'epic') return []
  const source = type.level === 'task' ? issues.value : epics.value
  return (source ?? []).filter(item => item.key !== props.card.key && allowsParent(type, item.cardType?.id))
})
const parentItems = computed(() => [
  ...(target.value?.level === 'issue' && !target.value.parentRequired ? [{ value: NONE, label: t('projects.epics.none') }] : []),
  ...parents.value.map(item => ({ value: item.key, label: `${item.key} ${item.title}` }))
])
const parentMissing = computed(() => !!target.value && target.value.level !== 'epic' && !parentItems.value.some(item => item.value === parent.value))
const cleared = computed(() => {
  const { estimate, priority, status, statusName } = props.card
  const level = target.value?.level
  if (!level || !levelChanged.value) return []
  return [
    level !== 'issue' && estimate ? t('cards.typeChange.clears.estimate', { points: estimate }, estimate) : undefined,
    level === 'epic' && priority ? t('cards.typeChange.clears.priority', { priority: t(`cards.priority.${priority}`) }) : undefined,
    level === 'epic' && status !== 'todo' ? t('cards.typeChange.clears.status', { status: statusName }) : undefined
  ].filter(Boolean)
})

function fitsParent(type: NonNullable<typeof current.value>) {
  if (type.level === 'issue' && !parentKey.value) return !type.parentRequired
  const source = type.level === 'task' ? issues.value : epics.value
  const found = source?.find(item => item.key === parentKey.value)
  // A parent that is not listed is left to the server to judge.
  return !found || allowsParent(type, found.cardType?.id)
}

function ask(id: string) {
  targetId.value = id
  failure.value = undefined
  parent.value = !levelChanged.value && parentKey.value && fitsParent(target.value!) ? parentKey.value : NONE
  if (target.value!.level === 'task') void loadIssues()
  open.value = true
}

async function apply(id: string, newParent?: string | null) {
  if (pending.value) return
  pending.value = true
  failure.value = undefined
  try {
    await store.changeCardType(props.card.key, props.card.project.id, { cardTypeId: id, parentKey: newParent })
    open.value = false
  } catch (cause) {
    const message = (cause as { data?: { error?: { message?: string } } }).data?.error?.message || t('cards.typeChange.failed')
    if (open.value) failure.value = message
    else toast.add({ title: message, color: 'error' })
  } finally {
    pending.value = false
  }
}

function choose(id: string) {
  const type = all.value.find(item => item.id === id)
  if (!type || id === current.value?.id) return
  if (type.level === props.card.type && fitsParent(type)) void apply(id)
  else ask(id)
}

function submit() {
  if (!target.value || blocked.value || parentMissing.value) return
  const newParent = target.value.level === 'epic' || parent.value === NONE ? null : parent.value
  void apply(target.value.id, newParent)
}

const menuItems = computed<DropdownMenuItem[][]>(() => CARD_TYPES
  .map(level => all.value.filter(type => type.level === level && !type.archived).map(type => ({
    label: type.name,
    icon: `i-tabler-${type.icon}`,
    type: 'checkbox' as const,
    checked: type.id === current.value?.id,
    onSelect: () => choose(type.id)
  })))
  .filter(group => group.length))
</script>

<template>
  <div class="contents">
    <dt class="text-dimmed">
      {{ $t('cards.typeChange.label') }}
    </dt>
    <dd>
      <UDropdownMenu :items="menuItems">
        <button
          type="button"
          :aria-label="$t('cards.typeChange.button', { type: card.cardType?.name ?? '' })"
          :disabled="disabled || pending || !all.length"
          class="inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded text-start text-[13px] text-highlighted focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-60 max-md:min-h-8"
          data-type-trigger
        >
          <CardTypeIcon
            :type="card.type"
            :card-type="card.cardType"
            class="size-3.5"
          />
          <span class="truncate">{{ card.cardType?.name }}</span>
          <UIcon
            name="i-tabler-chevron-down"
            class="size-3 shrink-0 text-dimmed"
            aria-hidden="true"
          />
        </button>
      </UDropdownMenu>

      <component
        :is="phone ? UDrawer : UModal"
        v-model:open="open"
        :title="$t('cards.typeChange.title', { key: card.key, type: target?.name ?? '' })"
        :description="$t('cards.typeChange.description')"
      >
        <template #body>
          <form
            class="flex flex-col gap-4"
            @submit.prevent="submit"
          >
            <p
              v-if="blocked"
              class="text-sm text-error"
              role="alert"
            >
              {{ $t(card.type === 'epic' ? 'cards.typeChange.hasIssues' : 'cards.typeChange.hasTasks', { count: childCount }, childCount) }}
            </p>
            <template v-else-if="target">
              <UFormField
                v-if="target.level !== 'epic'"
                :label="$t('cards.typeChange.parent')"
                :help="target.level === 'task' ? $t('cards.typeChange.needsIssue', { type: target.name }) + (card.epic ? ` ${$t('cards.typeChange.epicReplaced', { epic: card.epic.title })}` : '') : undefined"
              >
                <USelect
                  v-model="parent"
                  :items="parentItems"
                  :placeholder="$t('cards.typeChange.choose')"
                  class="w-full"
                  data-type-parent
                />
              </UFormField>
              <div
                v-if="cleared.length"
                class="text-sm text-muted"
                data-type-cleared
              >
                {{ $t('cards.typeChange.clears.intro') }}
                <ul class="list-disc ps-5">
                  <li
                    v-for="line in cleared"
                    :key="line"
                  >
                    {{ line }}
                  </li>
                </ul>
              </div>
            </template>
            <p
              v-if="failure"
              class="text-sm text-error"
              role="alert"
            >
              {{ failure }}
            </p>
            <div class="flex justify-end gap-2 max-md:[&>*]:h-11 max-md:[&>*]:flex-1 max-md:[&>*]:justify-center">
              <UButton
                color="neutral"
                variant="ghost"
                :disabled="pending"
                @click="open = false"
              >
                {{ $t('cards.typeChange.cancel') }}
                <UKbd
                  value="Esc"
                  class="max-md:hidden"
                />
              </UButton>
              <UButton
                type="submit"
                :loading="pending"
                :disabled="blocked || parentMissing"
              >
                {{ $t('cards.typeChange.submit') }}
                <UKbd
                  value="enter"
                  variant="onPrimary"
                  class="max-md:hidden"
                />
              </UButton>
            </div>
          </form>
        </template>
      </component>
    </dd>
  </div>
</template>
