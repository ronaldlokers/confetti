<script setup lang="ts">
import { UDrawer, UPopover } from '#components'
import type { CardDetailResponse, CardLink, CardReference, CreateLink } from '#shared/contracts/card'
import { useProjectStore } from '~/stores/project'

const props = defineProps<{ card: CardDetailResponse, readOnly: boolean }>()
const store = useProjectStore()
const { t } = useI18n()
const cardLink = useContextualCardLink()
const endpoint = `/api/v1/cards/${props.card.key}/links`
const { data: links, error, refresh } = useLazyFetch<CardLink[]>(endpoint, { server: false })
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
const options = computed(() => results.value.map(item => ({
  ...item,
  reason: item.key === props.card.key ? 'self' : links.value?.some(link => link.key === item.key && link.relationship === kind.value) ? 'linked' : ''
})))

watch(open, (value) => {
  if (!value) {
    query.value = ''
    kind.value = 'blocks'
    failure.value = ''
  }
})
watch(kind, () => {
  failure.value = ''
  selected.value = 0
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
    class="space-y-2"
    data-card-links
  >
    <div class="flex items-center justify-between">
      <h2 class="text-sm font-semibold text-highlighted">
        {{ t('cards.relationships.heading') }}
      </h2>
      <component
        :is="mobile ? UDrawer : UPopover"
        v-if="!readOnly"
        v-model:open="open"
        :title="t('cards.relationships.add')"
      >
        <UButton
          icon="i-tabler-link"
          color="neutral"
          variant="outline"
          size="sm"
          :disabled="saving"
        >
          {{ t('cards.relationships.add') }}
        </UButton>
        <template #content>
          <div
            class="w-full space-y-3 p-3 md:w-[420px]"
            @keydown.esc="open = false"
          >
            <h3
              v-if="mobile"
              class="text-base font-semibold text-highlighted"
            >
              {{ t('cards.relationships.sheet', { key: card.key }) }}
            </h3>
            <div class="flex rounded-lg bg-elevated p-1 md:w-fit">
              <button
                v-for="value in kinds"
                :key="value"
                type="button"
                class="grow cursor-pointer rounded-md px-2.5 py-2 text-[13px] font-medium md:py-1"
                :aria-pressed="kind === value"
                :class="kind === value ? 'bg-default text-highlighted shadow-sm' : 'text-muted'"
                @click="kind = value; search?.focus()"
              >
                {{ t(`cards.relationships.${value}`) }}
              </button>
            </div>
            <label class="block text-xs font-medium text-muted">
              {{ t('cards.relationships.search', { project: card.project.name }) }}
              <input
                ref="search"
                v-model="query"
                autofocus
                type="text"
                role="combobox"
                aria-expanded="true"
                :aria-controls="listId"
                :aria-activedescendant="options.length ? `${listId}-${selected}` : undefined"
                :placeholder="t('cards.relationships.placeholder')"
                maxlength="200"
                class="mt-1 block w-full rounded-lg border border-default bg-default px-3 py-2 text-base text-highlighted focus:outline-2 focus:outline-primary md:text-sm"
                @keydown.down.prevent="move(1)"
                @keydown.up.prevent="move(-1)"
                @keydown.enter.prevent="change()"
              >
            </label>
            <ul
              :id="listId"
              role="listbox"
              class="max-h-[34dvh] overflow-y-auto"
            >
              <li
                v-for="(item, index) in options"
                :id="`${listId}-${index}`"
                :key="item.key"
                role="option"
                :aria-selected="index === selected"
                :aria-disabled="!!item.reason"
                class="flex items-center gap-2 rounded-md p-2 text-[13px]"
                :class="item.reason ? 'opacity-60' : index === selected ? 'cursor-pointer bg-primary/10' : 'cursor-pointer'"
                @pointermove="!mobile && !item.reason && (selected = index)"
                @click="choose(index)"
              >
                <CardKey :card-key="item.key" />
                <CardTypeIcon :type="item.type" />
                <span class="min-w-0 flex-1 truncate">{{ item.title }}</span>
                <span class="text-xs text-muted">{{ item.reason ? t(`cards.relationships.${item.reason}`) : t(`cards.detail.status.${item.status}`) }}</span>
              </li>
            </ul>
            <p
              v-if="failure"
              role="alert"
              class="text-sm text-error"
            >
              {{ failure }}
            </p>
            <p
              v-else-if="!options.length"
              class="text-sm text-muted"
            >
              {{ t(searching ? 'cards.relationships.loading' : 'cards.relationships.none') }}
            </p>
            <footer
              v-if="mobile"
              class="flex items-center justify-end gap-2 border-t border-default pt-3 pb-[env(safe-area-inset-bottom)]"
            >
              <UButton
                color="neutral"
                variant="outline"
                @click="open = false"
              >
                {{ t('cards.relationships.cancel') }}
              </UButton>
              <UButton
                :loading="saving"
                :disabled="!options[selected] || !!options[selected]?.reason"
                @click="change()"
              >
                {{ t('cards.relationships.confirm', { key: options[selected]?.key ?? '' }) }}
              </UButton>
            </footer>
            <footer class="hidden items-center gap-1 border-t border-default pt-2 text-xs text-muted md:flex">
              <UKbd>↑</UKbd><UKbd>↓</UKbd>{{ t('cards.relationships.move') }}
              <UKbd class="ms-2">
                ↵
              </UKbd>{{ t('cards.relationships.link') }}
              <UKbd class="ms-2">
                Esc
              </UKbd>{{ t('cards.relationships.close') }}
            </footer>
          </div>
        </template>
      </component>
    </div>
    <p
      v-if="error || (!open && failure)"
      role="alert"
      class="text-sm text-error"
    >
      {{ failure || t('cards.relationships.loadError') }}
    </p>
    <ul
      v-if="links?.length"
      class="divide-y divide-default rounded-xl border border-default"
    >
      <li
        v-for="link in links"
        :key="link.id"
        class="flex items-center gap-1 px-2 py-1 text-[13px]"
      >
        <NuxtLink
          :to="cardLink(link.key)"
          class="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1 rounded-md p-1.5 hover:bg-elevated"
        >
          <span class="w-full text-xs text-muted md:w-28">{{ t(`cards.relationships.${link.relationship}`) }}</span>
          <CardKey :card-key="link.key" />
          <span class="min-w-0 flex-1 truncate text-highlighted">{{ link.title }}</span>
          <span class="inline-flex items-center gap-1 text-xs text-muted">
            <CardStatusIcon
              v-if="!link.archived"
              :status="link.status"
            />
            {{ link.archived ? t('cards.relationships.archived') : t(`cards.detail.status.${link.status}`) }}
          </span>
        </NuxtLink>
        <UButton
          v-if="!readOnly"
          color="neutral"
          variant="ghost"
          icon="i-tabler-unlink"
          :aria-label="t('cards.relationships.remove', { key: link.key, relationship: t(`cards.relationships.${link.relationship}`).toLowerCase() })"
          :disabled="saving"
          @click="change(link)"
        />
      </li>
    </ul>
  </section>
</template>
