<script setup lang="ts">
import type { PullRequestChecks, PullRequestReview, PullRequestState } from '#shared/contracts/connectors'
import type { CardPullRequestList } from '#shared/contracts/pull-request'
import { useProjectStore } from '~/stores/project'

const props = defineProps<{ cardKey: string, readOnly: boolean }>()
const store = useProjectStore()
const { t } = useI18n()
const endpoint = `/api/v1/cards/${props.cardKey}/pull-requests`
const { data, error, refresh } = useLazyFetch<CardPullRequestList>(endpoint, { server: false, watch: [() => store.liveVersion] })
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

const looks: Record<PullRequestState, { icon: string, color: string }> = {
  open: { icon: 'i-tabler-git-pull-request', color: 'text-success' },
  merged: { icon: 'i-tabler-git-merge', color: 'text-primary' },
  draft: { icon: 'i-tabler-git-pull-request-draft', color: 'text-muted' },
  closed: { icon: 'i-tabler-git-pull-request-closed', color: 'text-error' }
}
const results: Record<Exclude<PullRequestChecks | PullRequestReview, 'none'>, { icon: string, color: string }> = {
  running: { icon: 'i-tabler-clock', color: 'text-warning' },
  passing: { icon: 'i-tabler-circle-check', color: 'text-success' },
  failing: { icon: 'i-tabler-circle-x', color: 'text-error' },
  approved: { icon: 'i-tabler-user-check', color: 'text-success' },
  changes_requested: { icon: 'i-tabler-message-report', color: 'text-error' }
}
const items = computed(() => (data.value?.items ?? []).map(item => ({
  ...item,
  name: `${item.repository}#${item.number}`,
  look: item.disconnected ? { icon: looks.open.icon, color: 'text-muted' } : looks[item.state],
  label: t(`cards.pullRequests.states.${item.disconnected ? 'disconnected' : item.state}`),
  // A closed or disconnected one is no longer followed, so its results would mislead.
  results: item.disconnected || item.state === 'closed'
    ? []
    : [item.checks, item.review].filter(result => result !== 'none').map(result => ({ ...results[result], label: t(`cards.pullRequests.results.${result}`) }))
})))
// Without a connected repository there is nothing to link, and mostly nothing to show.
const canLink = computed(() => !props.readOnly && !!data.value?.linkExample)

const adding = ref(false)
const removing = ref(false)
const failure = ref('')
const trigger = useTemplateRef('trigger')

function close() {
  adding.value = false
  // The drawer does this itself.
  if (!mobile.value) trigger.value?.focus()
}

async function changed() {
  store.activityVersion++
  await refresh()
}

async function linked() {
  close()
  await changed()
}

async function remove(id: string) {
  if (removing.value) return
  removing.value = true
  failure.value = ''
  try {
    await $fetch(`${endpoint}/${id}`, { method: 'DELETE' })
    await changed()
  } catch (cause) {
    failure.value = (cause as { data?: { error?: { message?: string } } }).data?.error?.message || t('cards.pullRequests.failed')
  } finally {
    removing.value = false
  }
}
</script>

<template>
  <section
    v-if="error || items.length || data?.linkExample"
    class="flex min-w-0 flex-col gap-2 md:gap-2.5"
    data-card-pull-requests
  >
    <div class="flex items-center justify-between">
      <h2 class="text-xs/[18px] font-semibold tracking-[0.06em] text-dimmed uppercase">
        {{ t('cards.pullRequests.heading') }}
      </h2>
      <button
        v-if="canLink"
        ref="trigger"
        type="button"
        class="inline-flex h-11 cursor-pointer items-center gap-1.5 rounded-[10px] border bg-elevated px-3 text-[13px] font-medium text-highlighted md:h-[30px] md:rounded-lg"
        :class="adding ? 'border-primary' : 'border-default hover:border-accented'"
        :aria-label="t('cards.pullRequests.add')"
        :aria-expanded="adding"
        @click="adding = !adding"
      >
        <UIcon
          name="i-tabler-link"
          class="size-3.5"
        />
        {{ t(mobile ? 'cards.pullRequests.link' : 'cards.pullRequests.add') }}
      </button>
    </div>

    <div
      v-if="data"
      class="divide-y divide-default rounded-xl border border-default bg-elevated"
    >
      <ul
        v-if="items.length"
        class="divide-y divide-default"
      >
        <li
          v-for="item in items"
          :key="item.id"
          class="flex min-h-14 items-center gap-3 py-2.5 ps-4 pe-2 md:pe-4"
        >
          <UIcon
            :name="item.look.icon"
            class="size-[18px] shrink-0"
            :class="item.look.color"
          />
          <div class="flex min-w-0 flex-1 flex-col gap-0.5">
            <a
              :href="item.url"
              target="_blank"
              rel="noopener noreferrer"
              class="text-sm font-semibold wrap-anywhere text-highlighted hover:underline"
            >{{ item.title }}</a>
            <span class="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
              <span class="min-w-0 wrap-anywhere">{{ item.name }}</span>
              <span :class="item.look.color">{{ item.label }}</span>
              <span
                v-for="result in item.results"
                :key="result.label"
                class="inline-flex items-center gap-1 whitespace-nowrap"
                :class="result.color"
              >
                <UIcon
                  :name="result.icon"
                  class="size-3.5 shrink-0"
                />
                {{ result.label }}
              </span>
            </span>
          </div>
          <UButton
            v-if="!readOnly"
            color="neutral"
            variant="ghost"
            icon="i-tabler-x"
            class="size-11 shrink-0 justify-center p-0 text-dimmed md:size-7"
            :ui="{ leadingIcon: 'size-4 md:size-3.5' }"
            :aria-label="t('cards.pullRequests.remove', { name: item.name })"
            :disabled="removing"
            @click="remove(item.id)"
          />
        </li>
      </ul>
      <p
        v-else-if="mobile || !adding"
        class="px-4 py-3.5 text-[13px] text-muted"
      >
        {{ t(readOnly ? 'cards.pullRequests.none' : mobile ? 'cards.pullRequests.emptyShort' : 'cards.pullRequests.empty', { key: cardKey }) }}
      </p>
      <CardPullRequestForm
        v-if="adding && canLink && !mobile"
        class="px-4 py-2.5"
        :endpoint="endpoint"
        :example="data.linkExample!"
        :mobile="false"
        @linked="linked"
        @cancel="close"
      />
    </div>
    <p
      v-if="error || failure"
      role="alert"
      class="text-sm text-error"
    >
      {{ failure || t('cards.pullRequests.loadError') }}
    </p>
    <UDrawer
      v-if="canLink && mobile"
      v-model:open="adding"
      :title="t('cards.pullRequests.add')"
      :ui="{ content: 'rounded-t-[18px] bg-elevated' }"
    >
      <template #content>
        <div class="flex flex-col gap-3 px-4 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <h3 class="text-base font-semibold text-highlighted">
            {{ t('cards.pullRequests.add') }}
          </h3>
          <CardPullRequestForm
            :endpoint="endpoint"
            :example="data!.linkExample!"
            mobile
            @linked="linked"
            @cancel="close"
          />
        </div>
      </template>
    </UDrawer>
  </section>
</template>
