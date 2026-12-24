<script setup lang="ts">
import type { CardDetailResponse, CardLink, CardReference, CreateLink } from '#shared/contracts/card'
import { useProjectStore } from '~/stores/project'

const props = defineProps<{ card: CardDetailResponse, readOnly: boolean }>()
const store = useProjectStore()
const { t } = useI18n()
const cardLink = useContextualCardLink()
const endpoint = `/api/v1/cards/${props.card.key}/links`
const { data: links, error, refresh } = useLazyFetch<CardLink[]>(endpoint, { server: false, watch: [() => store.liveVersion] })
const open = ref(false)
const mobile = ref(false)
onMounted(() => {
  const media = window.matchMedia('(max-width: 767px)')
  const resize = () => {
    mobile.value = media.matches
  }
  resize()
  media.addEventListener('change', resize)
  onBeforeUnmount(() => media.removeEventListener('change', resize))
})

const kinds = ['blocks', 'duplicates', 'relates_to'] as const
const kind = ref<CreateLink['kind']>('blocks')
const query = ref('')
const results = ref<CardReference[]>([])
const selected = ref(0)
const searching = ref(false)
const saving = ref(false)
const failure = ref('')
const listId = useId()
const search = useTemplateRef('search')
const trigger = useTemplateRef('trigger')
const optionLabel = t('cards.relationships.search')

function highlight(title: string) {
  const term = query.value.trim()
  const at = term ? title.toLowerCase().indexOf(term.toLowerCase()) : -1
  return at < 0 ? [title, '', ''] : [title.slice(0, at), title.slice(at, at + term.length), title.slice(at + term.length)]
}

const options = computed(() => results.value.map(item => ({
  ...item,
  parts: highlight(item.title),
  reason: item.key === props.card.key ? 'self' : links.value?.some(link => link.key === item.key && link.relationship === kind.value) ? 'linked' : ''
})))

watch(open, (value) => {
  if (value) {
    nextTick(() => search.value?.focus())
  } else {
    trigger.value?.focus()
    query.value = ''
    kind.value = 'blocks'
    failure.value = ''
  }
})
watch(kind, () => {
  failure.value = ''
  selected.value = Math.max(0, options.value.findIndex(item => !item.reason))
})
watch([open, query], ([visible, q], _, cleanup) => {
  results.value = []
  selected.value = 0
  failure.value = ''
  if (!visible) return
  searching.value = true
  const controller = new AbortController()
  const timer = setTimeout(async () => {
    try {
      const found = await $fetch<CardReference[]>(`/api/v1/projects/${props.card.project.id}/cards/search`, {
        query: { q, links: 'true' }, signal: controller.signal
      })
      if (!controller.signal.aborted) {
        results.value = found
        selected.value = Math.max(0, options.value.findIndex(item => !item.reason))
      }
    } catch {
      if (!controller.signal.aborted) failure.value = t('cards.relationships.loadError')
    } finally {
      if (!controller.signal.aborted) searching.value = false
    }
  }, 150)
  cleanup(() => {
    clearTimeout(timer)
    controller.abort()
  })
})

function choose(index: number) {
  const item = options.value[index]
  if (!item || saving.value) return
  failure.value = ''
  if (item.reason === 'linked') {
    failure.value = t('cards.relationships.duplicate', {
      source: props.card.key, relationship: t(`cards.relationships.${kind.value}`).toLowerCase(), target: item.key
    })
  }
  if (item.reason) return
  selected.value = index
  if (!mobile.value) void change()
}

function move(delta: number) {
  const count = options.value.length
  for (let step = 1; step <= count; step++) {
    const index = (selected.value + delta * step + count) % count
    if (options.value[index]?.reason) continue
    selected.value = index
    document.getElementById(`${listId}-${index}`)?.scrollIntoView({ block: 'nearest' })
    break
  }
}

async function change(item?: CardLink) {
  const target = options.value[selected.value]
  if (saving.value || (!item && (!target || target.reason))) return
  saving.value = true
  failure.value = ''
  const relationship = item?.relationship ?? kind.value
  try {
    if (item) await $fetch(`${endpoint}/${item.id}`, { method: 'DELETE' })
    else await $fetch(endpoint, { method: 'POST', body: { kind: relationship, target: target!.key } })
    if (relationship === 'blocks') store.updateBlockers(item?.key ?? target!.key, props.card.key, item ? null : props.card.status !== 'done')
    if (item && relationship === 'blocked_by') store.updateBlockers(props.card.key, item.key, null)
    store.activityVersion++
    open.value = false
    await refresh()
  } catch (cause) {
    const message = (cause as { data?: { error?: { message?: string } } }).data?.error?.message
    failure.value = message?.includes('blocking cycle') ? t('cards.relationships.cycle') : message || t('cards.relationships.failed')
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <section
    class="flex min-w-0 flex-col gap-2 md:gap-2.5"
    data-card-links
  >
    <div class="flex items-center justify-between">
      <h2 class="text-xs/[18px] font-semibold tracking-[0.06em] text-dimmed uppercase">
        {{ t('cards.relationships.heading') }}
      </h2>
      <button
        v-if="!readOnly"
        ref="trigger"
        type="button"
        class="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-[10px] border bg-elevated px-2.5 text-[13px] font-medium text-highlighted md:h-[30px] md:rounded-lg md:px-3"
        :class="open ? 'border-primary' : 'border-default hover:border-accented'"
        :aria-expanded="open"
        :disabled="saving"
        @click="open = !open"
      >
        <UIcon
          name="i-tabler-link"
          class="size-3.5"
        />
        {{ t('cards.relationships.add') }}
      </button>
    </div>
    <CardRelationshipDialog
      v-if="!readOnly"
      v-model:open="open"
      :mobile="mobile"
    >
      <div
        class="flex max-h-[82dvh] flex-col max-md:px-3 max-md:pb-4"
        @keydown.esc.stop.prevent="open = false"
      >
        <div
          v-if="mobile"
          class="flex h-11 shrink-0 items-center justify-between ps-2"
        >
          <h3 class="text-base font-semibold text-highlighted">
            {{ t('cards.relationships.sheet', { key: card.key }) }}
          </h3>
          <UButton
            icon="i-tabler-x"
            color="neutral"
            variant="ghost"
            class="size-11 justify-center"
            :aria-label="t('cards.relationships.dismiss')"
            @click="open = false"
          />
        </div>
        <div class="flex shrink-0 flex-col gap-2 px-1 pt-1 pb-1 md:px-2.5 md:pt-2.5 md:pb-1.5">
          <div
            role="group"
            :aria-label="t('cards.relationships.type')"
            class="flex gap-0.5 rounded-[10px] bg-accented p-[3px] md:w-fit md:rounded-lg"
          >
            <button
              v-for="value in kinds"
              :key="value"
              type="button"
              class="h-9 grow cursor-pointer rounded-lg px-1 text-xs font-medium md:h-7 md:rounded-md md:px-3"
              :aria-pressed="kind === value"
              :class="kind === value ? 'bg-elevated text-highlighted ring ring-default' : 'text-muted'"
              @click="kind = value; search?.focus()"
            >
              {{ t(`cards.relationships.${value}`) }}
            </button>
          </div>
          <label class="flex flex-col gap-1 text-[11px] font-medium text-dimmed">
            <span class="max-md:sr-only">{{ optionLabel }}</span>
            <span
              class="flex h-11 items-center gap-2 rounded-[10px] border bg-default px-3 md:h-8 md:rounded-md md:px-2"
              :class="failure ? 'border-error ring-[3px] ring-error/15' : 'border-default focus-within:border-primary focus-within:ring-[3px] focus-within:ring-primary/15'"
            >
              <UIcon
                v-if="mobile"
                name="i-tabler-search"
                class="size-4"
              />
              <input
                ref="search"
                v-model="query"
                autofocus
                type="search"
                role="combobox"
                aria-expanded="true"
                :aria-controls="listId"
                :aria-invalid="!!failure"
                :aria-describedby="failure ? listId + '-error' : undefined"
                :aria-activedescendant="options.length ? `${listId}-${selected}` : undefined"
                :placeholder="t('cards.relationships.placeholder')"
                maxlength="200"
                class="min-w-0 flex-1 bg-transparent text-base font-normal text-highlighted outline-none md:text-[13px]"
                @keydown.down.prevent="move(1)"
                @keydown.up.prevent="move(-1)"
                @keydown.enter.prevent="change()"
              >
            </span>
          </label>
        </div>
        <ul
          :id="listId"
          role="listbox"
          :aria-label="optionLabel"
          class="min-h-0 overflow-y-auto px-1 md:py-1"
        >
          <li
            v-for="(item, index) in options"
            :id="`${listId}-${index}`"
            :key="item.key"
            role="option"
            :aria-selected="index === selected && !item.reason"
            :aria-disabled="!!item.reason"
            class="flex min-h-12 items-center gap-2.5 rounded-lg px-2 text-sm text-highlighted md:grid md:min-h-9 md:grid-cols-[minmax(44px,max-content)_52px_minmax(0,1fr)_auto] md:gap-2 md:text-[13px]"
            :class="item.reason ? 'opacity-55' : index === selected ? 'cursor-pointer bg-primary/15' : 'cursor-pointer'"
            @pointermove="!mobile && !item.reason && (selected = index)"
            @click="choose(index)"
          >
            <CardKey :card-key="item.key" />
            <CardKindIcon
              v-if="item.type === 'issue'"
              :kind="item.issueKind"
              named
            />
            <CardTypeIcon
              v-else
              :type="item.type"
            />
            <span
              v-if="mobile"
              class="min-w-0 flex-1 truncate"
            >{{ item.title }}<span
              v-if="item.project"
              class="block text-xs text-dimmed"
            >{{ item.project }}</span></span>
            <span
              v-else
              class="truncate"
            >{{ item.parts[0] }}<mark class="bg-transparent font-bold text-inherit underline underline-offset-2">{{ item.parts[1] }}</mark>{{ item.parts[2] }}<span
              v-if="item.project"
              class="ms-1.5 text-xs text-dimmed"
            >{{ item.project }}</span></span>
            <span
              v-if="item.reason || !mobile"
              class="text-xs whitespace-nowrap text-dimmed"
              :class="{ capitalize: !item.reason }"
            >
              {{ item.reason ? t(`cards.relationships.${mobile && item.reason === 'linked' ? 'shortLinked' : item.reason}`) : t(`cards.detail.status.${item.status}`) }}
            </span>
          </li>
        </ul>
        <p
          v-if="failure"
          :id="listId + '-error'"
          role="alert"
          class="flex items-center gap-1.5 px-2.5 py-1.5 text-[13px] text-error"
        >
          <UIcon
            name="i-tabler-alert-circle"
            class="size-4 shrink-0"
          />
          {{ failure }}
        </p>
        <p
          v-else-if="!options.length"
          class="px-3 py-2 text-sm text-muted"
        >
          {{ t(searching ? 'cards.relationships.loading' : 'cards.relationships.none') }}
        </p>
        <footer
          v-if="mobile"
          class="mt-1 flex shrink-0 gap-2 border-t border-default px-1 pt-3 pb-[env(safe-area-inset-bottom)]"
        >
          <UButton
            color="neutral"
            variant="outline"
            class="h-12 flex-1 justify-center rounded-xl text-sm font-semibold"
            @click="open = false"
          >
            {{ t('cards.relationships.cancel') }}
          </UButton>
          <UButton
            class="h-12 flex-2 justify-center rounded-xl text-sm font-semibold"
            :loading="saving"
            :disabled="!options[selected] || !!options[selected]?.reason"
            @click="change()"
          >
            {{ t('cards.relationships.confirm', { key: options[selected]?.key ?? '' }) }}
          </UButton>
        </footer>
        <footer
          v-else
          class="flex shrink-0 flex-wrap items-center gap-3 border-t border-default bg-accented px-3 py-2 text-[11px] text-dimmed"
        >
          <span><UKbd>↑</UKbd> <UKbd>↓</UKbd> {{ t('cards.relationships.move') }}</span>
          <span><UKbd>↵</UKbd> {{ t('cards.relationships.link') }}</span>
          <span><UKbd>Esc</UKbd> {{ t('cards.relationships.close') }}</span>
        </footer>
      </div>
    </CardRelationshipDialog>
    <p
      v-if="error || (!open && failure)"
      role="alert"
      class="text-sm text-error"
    >
      {{ failure || t('cards.relationships.loadError') }}
    </p>
    <ul
      v-if="links?.length"
      class="divide-y divide-default rounded-xl border border-default bg-elevated"
    >
      <li
        v-for="link in links"
        :key="link.id"
        class="flex min-h-[68px] items-center gap-2 py-1.5 ps-3 pe-1 md:min-h-12 md:gap-2.5 md:py-1 md:pe-1.5"
      >
        <span class="flex min-w-0 flex-1 items-center gap-2.5 max-md:hidden">
          <span class="w-[120px] shrink-0 text-xs text-muted">{{ t(`cards.relationships.${link.relationship}`) }}</span>
          <span class="flex min-w-0 flex-1"><CardReferenceChip :card="link" /></span>
          <span
            v-if="link.project"
            class="max-w-[160px] shrink-0 truncate text-xs text-dimmed"
          >{{ link.project }}</span>
        </span>
        <NuxtLink
          :to="cardLink(link.key)"
          class="flex min-w-0 flex-1 flex-col gap-0.5 text-[13px] text-highlighted md:hidden"
        >
          <span class="flex flex-wrap items-center gap-1 text-xs text-muted">
            <span>{{ t(`cards.relationships.${link.relationship}`) }}</span>
            <CardKey :card-key="link.key" />
            <span v-if="link.project">{{ link.project }}</span>
            <span
              class="inline-flex h-[18px] items-center rounded-full px-2 text-[11px] font-medium capitalize"
              :class="link.archived ? 'text-muted' : STATUS_PILL[link.status]"
            >
              {{ link.archived ? t('cards.relationships.archived') : t(`cards.detail.status.${link.status}`) }}
            </span>
          </span>
          <span class="truncate">{{ link.title }}</span>
        </NuxtLink>
        <UButton
          v-if="!readOnly"
          color="neutral"
          variant="ghost"
          icon="i-tabler-link-off"
          class="size-11 shrink-0 justify-center p-0 text-dimmed md:size-7"
          :ui="{ leadingIcon: 'size-4 md:size-3.5' }"
          :aria-label="t('cards.relationships.remove', { key: link.key, relationship: t(`cards.relationships.${link.relationship}`).toLowerCase() })"
          :disabled="saving"
          @click="change(link)"
        />
      </li>
    </ul>
  </section>
</template>
