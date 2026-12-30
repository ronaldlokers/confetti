<script setup lang="ts">
import { CUSTOM_FIELD_MAX_ON_CARD } from '#shared/constants/project'
import type { CustomFieldListResponse, CustomFieldResponse } from '#shared/contracts/custom-field'

const props = defineProps<{ projectId: string }>()
const { t } = useI18n()
const toast = useToast()
const base = `/api/v1/projects/${props.projectId}/custom-fields`
const { data: list, refresh } = await useFetch<CustomFieldListResponse>(base, { query: { archived: 'true' } })
const archived = computed(() => list.value?.items.filter(item => item.archived) ?? [])

const failed = (message?: string) => toast.add({ title: t('projects.customFields.error'), description: message || t('projects.customFields.errorDescription'), color: 'error' })
const serviceMessage = (error: unknown) => (error as { statusCode?: number }).statusCode === 400
  ? (error as { data?: { error?: { message?: string } } }).data?.error?.message
  : undefined

// Phones get a More actions sheet and bottom-sheet dialogs.
const mobile = ref(false)
onMounted(() => {
  const media = window.matchMedia('(max-width: 639px)')
  const update = () => mobile.value = media.matches
  update()
  media.addEventListener('change', update)
  onBeforeUnmount(() => media.removeEventListener('change', update))
})

// Display order: the server's, unless a drag or lift is under way.
const order = ref<string[]>([])
watch(() => list.value?.items, items => order.value = items?.filter(item => !item.archived).map(item => item.id) ?? [], { immediate: true })
const rows = computed(() => order.value.flatMap(id => list.value?.items.find(item => item.id === id) ?? []))
const nameOf = (id: string) => list.value?.items.find(item => item.id === id)?.name ?? ''
const typeLabel = (item: CustomFieldResponse) => t(`projects.customFields.types.${item.type}`)
const typeDetail = (item: CustomFieldResponse) => item.type === 'range'
  ? [t(`projects.customFields.types.${item.rangeOf}`), item.currency].filter(Boolean).join(', ')
  : item.type === 'currency'
    ? item.currency
    : item.type === 'single_select' ? t('projects.customFields.optionCount', { count: item.options.length }, item.options.length) : undefined

async function saveOrder(from: string[]) {
  if (order.value.join() === from.join()) return
  try {
    await $fetch(`${base}/order`, { method: 'PUT', body: { ids: order.value } })
  } catch {
    failed()
  }
  await refresh()
  // A failed refresh keeps the order the server has, never the unsaved one.
  order.value = list.value?.items.filter(item => !item.archived).map(item => item.id) ?? order.value
}

const announcement = ref('')
const { lifted, dragging, moveTo, handleKey, cancelLift, dragStart, dragOver, dragEnd } = useReorder(order, {
  focusGrip: id => document.querySelector<HTMLElement>(`[data-field-row="${id}"] [data-field-grip]`)?.focus(),
  drop: saveOrder,
  announce: (step, id) => announcement.value = step === 'cancelled'
    ? t('projects.customFields.cancelled', { name: nameOf(id) })
    : t(`projects.customFields.${step}`, { name: nameOf(id), position: order.value.indexOf(id) + 1, total: order.value.length })
})

// Create and edit share one dialog; `editing` set edits that field.
const dialogOpen = ref(false)
const editing = ref<CustomFieldResponse>()
function openDialog(item?: CustomFieldResponse) {
  editing.value = item
  dialogOpen.value = true
}

async function setArchived(item: CustomFieldResponse, value: boolean) {
  try {
    await $fetch(`${base}/${item.id}`, { method: 'PATCH', body: { archived: value } })
  } catch (error) {
    failed(serviceMessage(error))
    return
  } finally {
    await refresh()
  }
  if (!value) return
  // Archiving asks nothing; Undo restores it.
  toast.add({
    ...archiveToast(t('projects.customFields.undo'), () => setArchived(item, false)),
    title: t('projects.customFields.archivedToast', { name: item.name }),
    description: t('projects.customFields.archivedToastDescription')
  })
}

// At most CUSTOM_FIELD_MAX_ON_CARD active fields show on board cards; the server holds the same limit.
const onCards = computed(() => rows.value.filter(item => item.showOnCard).length)
const onCardsFull = computed(() => onCards.value >= CUSTOM_FIELD_MAX_ON_CARD)
const toggling = ref<string>()
async function setShowOnCard(item: CustomFieldResponse, value: boolean) {
  toggling.value = item.id
  try {
    await $fetch(`${base}/${item.id}`, { method: 'PATCH', body: { showOnCard: value } })
  } catch (error) {
    failed(serviceMessage(error))
  } finally {
    await refresh()
    toggling.value = undefined
  }
}

const archivedOpen = ref(false)

// The More actions sheet on phones.
const acting = ref<CustomFieldResponse>()
const actionsOpen = computed({
  get: () => acting.value !== undefined,
  set: (value) => {
    if (!value) acting.value = undefined
  }
})
const actingIndex = computed(() => acting.value ? order.value.indexOf(acting.value.id) : -1)
async function act(action: 'edit' | 'up' | 'down' | 'archive') {
  const item = acting.value
  acting.value = undefined
  if (!item) return
  if (action === 'edit') return openDialog(item)
  if (action === 'archive') return setArchived(item, true)
  const from = [...order.value]
  moveTo(item.id, order.value.indexOf(item.id) + (action === 'up' ? -1 : 1))
  await saveOrder(from)
}
</script>

<template>
  <div class="flex flex-col gap-6">
    <div
      v-if="!rows.length"
      class="flex flex-col items-center gap-2 rounded-xl border border-dashed border-default px-6 py-14 text-center"
      data-fields-empty
    >
      <UIcon
        name="i-tabler-forms"
        class="size-6 text-dimmed"
      />
      <h2 class="text-[15px] font-semibold">
        {{ $t('projects.customFields.emptyTitle') }}
      </h2>
      <p class="max-w-105 text-[13px] text-muted">
        {{ $t('projects.customFields.emptyDescription') }}
      </p>
      <UButton
        icon="i-tabler-plus"
        class="mt-2"
        aria-haspopup="dialog"
        data-field-new
        @click="openDialog()"
      >
        {{ $t('projects.customFields.new') }}
      </UButton>
    </div>

    <section
      v-else
      aria-labelledby="fields-heading"
      class="overflow-hidden rounded-xl border border-default bg-elevated"
      data-fields
    >
      <div class="flex flex-wrap items-start justify-between gap-3 px-4 py-3">
        <div class="flex min-w-0 flex-[1_1_280px] flex-col gap-0.5">
          <h2
            id="fields-heading"
            class="text-[13px] font-semibold"
          >
            {{ $t('projects.customFields.heading') }}
            <span class="font-normal text-dimmed sm:hidden">· {{ $t('projects.customFields.fieldCount', { count: rows.length }, rows.length) }}</span>
          </h2>
          <p
            id="fields-help"
            class="text-xs text-dimmed max-sm:hidden"
          >
            {{ $t('projects.customFields.reorderHint') }}
          </p>
        </div>
        <UButton
          icon="i-tabler-plus"
          size="sm"
          aria-haspopup="dialog"
          class="max-sm:hidden"
          data-field-new
          @click="openDialog()"
        >
          {{ $t('projects.customFields.new') }}
        </UButton>
      </div>
      <div
        class="grid grid-cols-[28px_minmax(0,1fr)_180px_72px_72px] items-center gap-3 border-t border-default px-4 py-2 text-xs text-dimmed max-sm:hidden"
        aria-hidden="true"
      >
        <span /><span>{{ $t('projects.customFields.name') }}</span><span>{{ $t('projects.customFields.type') }}</span><span>{{ $t('projects.customFields.onCards') }}</span><span />
      </div>
      <ol :aria-label="$t('projects.customFields.listLabel')">
        <li
          v-for="item in rows"
          :key="item.id"
          class="grid grid-cols-[28px_minmax(0,1fr)_180px_72px_72px] items-center gap-3 border-t border-default px-4 py-2 max-sm:grid-cols-[28px_minmax(0,1fr)_auto_36px]"
          :class="{ 'bg-accented': dragging === item.id || lifted?.id === item.id }"
          :data-field-row="item.id"
          :draggable="dragging === item.id || undefined"
          @dragstart="dragStart($event, item.id)"
          @dragend="dragEnd"
          @dragover="dragOver($event, item.id)"
          @drop.prevent
        >
          <button
            type="button"
            class="grid size-7 cursor-grab place-items-center rounded-md text-dimmed hover:bg-accented focus-visible:outline-2 focus-visible:outline-primary"
            :aria-label="$t('projects.customFields.reorder', { name: item.name })"
            aria-describedby="fields-help"
            :aria-pressed="lifted?.id === item.id"
            data-field-grip
            @mousedown="dragging = item.id"
            @keydown="handleKey($event, item.id)"
            @blur="cancelLift"
          >
            <UIcon
              name="i-tabler-grip-vertical"
              class="size-4"
            />
          </button>
          <span class="flex min-w-0 items-center gap-2">
            <UIcon
              :name="CUSTOM_FIELD_TYPE_ICONS[item.type]"
              class="size-4 shrink-0 text-muted"
              :title="typeLabel(item)"
            />
            <span class="flex min-w-0 flex-col">
              <span
                class="truncate text-sm font-medium"
                data-field-name-text
              >{{ item.name }}</span>
              <span class="truncate text-xs text-dimmed sm:hidden">{{ [typeLabel(item), typeDetail(item)].filter(Boolean).join(' · ') }}</span>
            </span>
          </span>
          <span
            class="flex items-center gap-1.5 text-[13px] text-muted max-sm:hidden"
            data-field-type-text
          >
            {{ typeLabel(item) }}
            <span
              v-if="typeDetail(item)"
              class="text-xs text-dimmed"
            >{{ typeDetail(item) }}</span>
          </span>
          <span
            class="flex"
            :title="mobile ? $t('projects.customFields.showOnCardShort') : undefined"
          >
            <USwitch
              :model-value="item.showOnCard"
              :disabled="toggling !== undefined || (!item.showOnCard && onCardsFull)"
              :aria-label="$t('projects.customFields.showOnCard', { name: item.name })"
              aria-describedby="fields-on-cards"
              data-field-on-card
              @update:model-value="setShowOnCard(item, $event)"
            />
          </span>
          <span class="flex justify-end gap-0.5 max-sm:hidden">
            <UButton
              icon="i-tabler-pencil"
              color="neutral"
              variant="ghost"
              size="sm"
              aria-haspopup="dialog"
              :aria-label="$t('projects.customFields.edit', { name: item.name })"
              data-field-edit
              @click="openDialog(item)"
            />
            <UButton
              icon="i-tabler-archive"
              color="neutral"
              variant="ghost"
              size="sm"
              :aria-label="$t('projects.customFields.archive', { name: item.name })"
              data-field-archive
              @click="setArchived(item, true)"
            />
          </span>
          <UButton
            icon="i-tabler-dots-vertical"
            color="neutral"
            variant="ghost"
            size="sm"
            class="sm:hidden"
            aria-haspopup="dialog"
            :aria-label="$t('projects.customFields.moreActions', { name: item.name })"
            data-field-more
            @click="acting = item"
          />
        </li>
      </ol>
      <p
        id="fields-on-cards"
        class="flex items-center gap-1.5 border-t border-default px-4 py-2.5 text-xs text-dimmed"
        data-fields-on-cards
      >
        <UIcon
          v-if="onCardsFull"
          name="i-tabler-ban"
          class="size-3.5 shrink-0"
        />
        <span class="max-sm:hidden">
          <i18n-t
            v-if="!onCards"
            keypath="projects.customFields.onCardsNone"
            scope="global"
          >
            <template #onCards><strong class="font-semibold text-muted">{{ $t('projects.customFields.onCards') }}</strong></template>
            <template #max>{{ CUSTOM_FIELD_MAX_ON_CARD }}</template>
          </i18n-t>
          <template v-else>{{ $t(onCardsFull ? 'projects.customFields.onCardsFull' : 'projects.customFields.onCardsCount', { count: onCards, max: CUSTOM_FIELD_MAX_ON_CARD }) }}</template>
        </span>
        <span class="sm:hidden">{{ $t('projects.customFields.onCardsSummary', { count: onCards, max: CUSTOM_FIELD_MAX_ON_CARD }) }}</span>
      </p>
      <p
        class="sr-only"
        role="status"
        aria-live="assertive"
        data-field-announce
      >
        {{ announcement }}
      </p>
    </section>

    <UButton
      v-if="rows.length"
      icon="i-tabler-plus"
      class="justify-center sm:hidden"
      aria-haspopup="dialog"
      data-field-new-mobile
      @click="openDialog()"
    >
      {{ $t('projects.customFields.new') }}
    </UButton>

    <section
      v-if="archived.length"
      class="overflow-hidden rounded-xl border border-default"
      data-fields-archived
    >
      <button
        type="button"
        class="flex w-full items-center gap-2 px-4 py-3 text-left text-[13px] font-semibold"
        :aria-expanded="archivedOpen"
        aria-controls="fields-archived-list"
        data-fields-archived-toggle
        @click="archivedOpen = !archivedOpen"
      >
        <UIcon
          name="i-tabler-chevron-right"
          class="size-4 text-dimmed transition-transform"
          :class="{ 'rotate-90': archivedOpen }"
        />
        {{ $t('projects.customFields.archived') }}
        <span class="rounded-full bg-elevated px-1.5 text-xs font-normal text-muted">{{ archived.length }}</span>
      </button>
      <div
        v-show="archivedOpen"
        id="fields-archived-list"
      >
        <ul>
          <li
            v-for="item in archived"
            :key="item.id"
            class="flex min-h-12 flex-wrap items-center gap-3 border-t border-default px-4 py-2"
            :data-field-row="item.id"
          >
            <UIcon
              :name="CUSTOM_FIELD_TYPE_ICONS[item.type]"
              class="size-4 shrink-0 text-dimmed"
              :title="typeLabel(item)"
            />
            <span
              class="min-w-0 flex-1 truncate text-sm font-medium text-muted"
              data-field-name-text
            >{{ item.name }}</span>
            <span class="text-xs text-dimmed">{{ typeLabel(item) }}</span>
            <UButton
              icon="i-tabler-restore"
              color="neutral"
              variant="outline"
              size="sm"
              :aria-label="$t('projects.customFields.restoreOf', { name: item.name })"
              data-field-restore
              @click="setArchived(item, false)"
            >
              {{ $t('projects.customFields.restore') }}
            </UButton>
          </li>
        </ul>
        <p class="border-t border-default px-4 py-3 text-xs text-dimmed">
          {{ $t('projects.customFields.archivedHint') }}
        </p>
      </div>
    </section>

    <ProjectsProjectCustomFieldDialog
      v-model:open="dialogOpen"
      :project-id="projectId"
      :field="editing"
      :fields="list?.items ?? []"
      :mobile="mobile"
      @saved="refresh"
    />

    <UDrawer
      v-model:open="actionsOpen"
      :title="acting?.name"
      :description="acting ? $t('projects.customFields.actionsPosition', { type: typeLabel(acting), position: actingIndex + 1, total: order.length }) : undefined"
      :ui="{ content: 'rounded-t-[18px] bg-elevated' }"
    >
      <template #body>
        <div
          class="flex flex-col gap-1"
          data-field-actions
        >
          <UButton
            icon="i-tabler-pencil"
            color="neutral"
            variant="ghost"
            class="h-11"
            @click="act('edit')"
          >
            {{ $t('projects.customFields.editAction') }}
          </UButton>
          <UButton
            icon="i-tabler-arrow-up"
            color="neutral"
            variant="ghost"
            class="h-11"
            :disabled="actingIndex <= 0"
            @click="act('up')"
          >
            {{ $t('projects.customFields.moveUp') }}
          </UButton>
          <UButton
            icon="i-tabler-arrow-down"
            color="neutral"
            variant="ghost"
            class="h-11"
            :disabled="actingIndex >= order.length - 1"
            @click="act('down')"
          >
            {{ $t('projects.customFields.moveDown') }}
          </UButton>
          <UButton
            icon="i-tabler-archive"
            color="neutral"
            variant="ghost"
            class="h-11"
            @click="act('archive')"
          >
            {{ $t('projects.customFields.archiveAction') }}
          </UButton>
          <p class="px-3 pt-1 text-xs text-dimmed">
            {{ $t('projects.customFields.archiveHint') }}
          </p>
        </div>
      </template>
    </UDrawer>
  </div>
</template>
