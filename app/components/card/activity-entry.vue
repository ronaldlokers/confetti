<script setup lang="ts">
import type { CustomFieldRangeType } from '#shared/constants/project'
import type { RangeValue } from '#shared/contracts/custom-field'
import type { CardStatus } from '#shared/constants/card'
import { useProjectStore } from '~/stores/project'

// One activity line: avatar with a tone badge, the sentence and its time. Slots named after a sentence
// param (`subject`, `cards`, ...) replace that param's plain text, so callers can render links.
const props = defineProps<{
  actor: string
  agent?: boolean
  app?: boolean
  icon: string
  tone: ActivityEntry['tone']
  keypath: string
  params: ActivityEntry['params']
  count?: number
  people?: ActivityPerson[]
  datetime: string
  time: string
}>()
const slots = useSlots()
const { t, locale } = useI18n()
const zone = useTimeZone()
const projectStore = useProjectStore()

const references = useCardReferences()
const linkedKey = computed(() => typeof props.params.otherKey === 'string' ? props.params.otherKey : undefined)
const linkedCard = computed(() => linkedKey.value && references.get(linkedKey.value))
onMounted(() => {
  if (linkedKey.value) references.load([linkedKey.value])
})

const statuses = ['fromStatus', 'toStatus'] as const

function customFieldText(value: string, type: string, currency?: string, rangeOf?: CustomFieldRangeType) {
  if (type === 'range') return rangeText(JSON.parse(value) as RangeValue, { rangeOf: rangeOf!, currency: currency ?? null }, locale.value, t)
  if (type === 'currency' && currency) return formatCurrency(value, locale.value, currency)
  if (type === 'date') return formatDate(value, locale.value, 'UTC')
  if (type === 'checkbox') return t(value === 'true' ? 'cards.customFields.yes' : 'cards.customFields.no')
  if (type === 'single_select' && !value) return t('cards.activity.deletedOption')
  return value
}

// Status names render as pills in the template; everything else is translated to plain text here.
const plain = computed(() => {
  const { fromStatus: _from, toStatus: _to, fromStatusName: _fromName, toStatusName: _toName, createdStatus: _status, createdStatusName: _statusName, createdPoints: _points, valueType, rangeOf, currency, fieldArchived, ...rest } = props.params
  const named: Record<string, string | number | undefined> = { ...rest, count: props.count ?? 1 }
  if (fieldArchived) named.field = `${props.params.field} (${t('cards.labels.archived')})`
  for (const key of ['fromValue', 'toValue']) {
    const value = props.params[key]
    if (typeof value === 'string') named[key] = customFieldText(value, String(valueType), currency as string | undefined, rangeOf as CustomFieldRangeType | undefined)
  }
  for (const key of ['fromKind', 'toKind']) {
    if (props.params[key]) named[key] = t(`cards.kind.${props.params[key]}`)
  }
  for (const key of ['fromPriority', 'toPriority']) {
    if (props.params[key]) named[key] = t(`cards.priority.${props.params[key]}`)
  }
  for (const key of ['fromDate', 'toDate']) {
    const date = props.params[key]
    if (typeof date === 'string') named[key] = date === 'none' ? t('cards.due.none') : formatDate(date, locale.value, 'UTC')
  }
  if (props.params.relationship) named.relationship = t(`cards.relationships.${props.params.relationship}`).toLowerCase()
  if (typeof props.params.reminderAt === 'string') {
    const time = props.params.reminderAt
      ? new Intl.DateTimeFormat(locale.value, { dateStyle: 'medium', timeStyle: 'short', timeZone: zone.value }).format(new Date(props.params.reminderAt))
      : t('cards.activity.reminderNoDate')
    named.reminder = props.params.note ? `“${props.params.note}” (${time})` : time
  }
  if (props.params.subject) named.subject = t(`cards.activity.subject.${props.params.subject}`)
  if (props.params.section) named.section = projectStore.sectionName(String(props.params.section))
  return named
})
const names = computed(() => [...new Set([...Object.keys(plain.value), ...Object.keys(slots), ...props.people ? ['people'] : []])])

// "themselves and Sanne Visser": the list's own words and separators, with a slot for each person.
const peopleParts = computed(() => {
  const people = props.people ?? []
  let index = 0
  return new Intl.ListFormat(locale.value, { type: 'conjunction' }).formatToParts(people.map((_, at) => String(at)))
    .map(part => part.type === 'element' ? { person: people[index++]! } : { text: part.value })
})

const badgeTone = {
  progress: 'bg-progress-soft text-progress',
  done: 'bg-done text-on-done',
  neutral: 'bg-accented text-highlighted'
}
</script>

<template>
  <li
    class="flex items-center gap-3.5 text-[13px] text-muted"
    data-activity-entry
  >
    <span
      class="relative size-7 flex-none"
      aria-hidden="true"
    >
      <UAvatar
        :text="initials(actor)"
        alt=""
        class="size-7 ring-[3px] ring-(--ui-bg)"
        :style="{ background: avatarColor(actor) }"
        :ui="{ fallback: 'text-[11px] font-semibold text-on-solid' }"
      />
      <span
        class="absolute -right-[5px] -bottom-1 grid size-4 place-items-center rounded-full border-2 border-(--ui-bg)"
        :class="badgeTone[tone]"
      >
        <UIcon
          :name="icon"
          class="size-2.5"
        />
      </span>
    </span>
    <span
      class="min-w-0 flex-1 break-words"
      data-activity-text
    >
      <b class="font-semibold text-highlighted">{{ actor }}</b>{{ ' ' }}<AgentBadge v-if="agent" /><AppBadge v-if="app" />{{ ' ' }}
      <i18n-t
        :keypath="keypath"
        :plural="Number(params.points ?? count ?? 1)"
        scope="global"
        tag="span"
      >
        <template
          v-for="name in names"
          :key="name"
          #[name]
        >
          <slot
            v-if="slots[name]"
            :name="name"
          />
          <template v-else-if="name === 'people'">
            <template
              v-for="(part, at) in peopleParts"
              :key="at"
            >
              <span v-if="'text' in part">{{ part.text }}</span>
              <span v-else-if="part.person.self">{{ $t('cards.activity.themselves') }}</span>
              <span
                v-else
                data-activity-person
              ><b class="font-semibold text-highlighted">{{ part.person.name }}</b><AgentBadge
                v-if="part.person.agent"
                class="ml-1"
              /></span>
            </template>
          </template>
          <CardReferenceChip
            v-else-if="name === 'otherKey' && linkedCard"
            :card="linkedCard"
          />
          <b
            v-else-if="name === 'field'"
            class="font-semibold text-highlighted"
          >{{ plain.field }}</b>
          <a
            v-else-if="name === 'pullRequest'"
            :href="String(params.url)"
            target="_blank"
            rel="noopener noreferrer"
            class="font-semibold text-highlighted hover:underline"
          >{{ plain.pullRequest }}</a>
          <template v-else-if="name === 'otherKey'">
            {{ plain.otherKey }} {{ plain.title }}
          </template>
          <template v-else>
            {{ plain[name] }}
          </template>
        </template>
        <template
          v-for="name in statuses"
          :key="name"
          #[name]
        >
          <span
            v-if="params[name]"
            class="inline-flex h-5 items-center rounded-full px-2 align-middle text-xs font-medium whitespace-nowrap"
            :class="STATUS_PILL[params[name] as CardStatus]"
            data-activity-status-pill
          >{{ params[`${name}Name`] ?? $t(`cards.detail.status.${params[name]}`) }}</span>
        </template>
      </i18n-t>
      <!-- A merged line is about several cards, so it names no single status or estimate. -->
      <template v-if="(count ?? 1) === 1">
        <template v-if="params.createdStatus">
          {{ ' ' }}
          <i18n-t
            keypath="cards.activity.createdStatus"
            scope="global"
            tag="span"
          >
            <template #status>
              <span
                class="inline-flex h-5 items-center rounded-full px-2 align-middle text-xs font-medium whitespace-nowrap"
                :class="STATUS_PILL[params.createdStatus as CardStatus]"
                data-activity-status-pill
              >{{ params.createdStatusName ?? $t(`cards.detail.status.${params.createdStatus}`) }}</span>
            </template>
          </i18n-t>
        </template>
        <span v-if="params.createdPoints">, {{ $t('cards.activity.createdPoints', Number(params.createdPoints), { named: { points: params.createdPoints } }) }}</span>
      </template>
      <slot name="more" />
    </span>
    <time
      class="text-xs whitespace-nowrap text-dimmed"
      :datetime="datetime"
    >{{ time }}</time>
  </li>
</template>
