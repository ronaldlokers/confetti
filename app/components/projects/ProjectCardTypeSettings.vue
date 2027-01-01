<script setup lang="ts">
import { allowsParent, type CardType } from '#shared/constants/card'
import { cardTypeNameSchema, type CardTypeResponse, type CardTypeUpdateInput } from '#shared/contracts/card-type'
import type { CardTypeForm } from './ProjectCardTypeFields.vue'

const props = defineProps<{ projectId: string }>()
const { t } = useI18n()
const toast = useToast()
const route = useRoute()
const base = `/api/v1/projects/${props.projectId}/card-types`
const { data: list, refresh } = await useFetch<{ items: CardTypeResponse[] }>(base, { query: { archived: 'true' } })

// Collections, Main, Steps: the order the sections show in, not the order of CARD_TYPES.
const LEVELS: CardType[] = ['epic', 'issue', 'task']
const items = computed(() => list.value?.items ?? [])
const active = (level: CardType) => items.value.filter(item => item.level === level && !item.archived)
const archived = computed(() => items.value.filter(item => item.archived))
const showArchived = ref(false)
const levelName = (level: CardType) => t(`projects.cardTypes.levels.${level}.name`)
const count = (item: CardTypeResponse) => t('projects.cardTypes.cardCount', { count: item.cardCount }, item.cardCount)

const status = (error: unknown) => (error as { statusCode?: number })?.statusCode
const failed = () => toast.add({ title: t('projects.cardTypes.error'), description: t('projects.cardTypes.errorDescription'), color: 'error' })
/** A refused change: the last type of its level, or one that cards turned out to have. */
function refused(error: unknown, item: CardTypeResponse) {
  if (status(error) !== 422) return failed()
  const lastOfLevel = !item.archived && active(item.level).length === 1
  toast.add({ title: lastOfLevel ? t('projects.cardTypes.lastOfLevel', { level: levelName(item.level) }) : t('projects.cardTypes.inUse'), color: 'error' })
}

async function patch(item: CardTypeResponse, body: CardTypeUpdateInput) {
  try {
    await $fetch(`${base}/${item.id}`, { method: 'PATCH', body })
  } catch (error) {
    refused(error, item)
  }
  await refresh()
}

// Each level reorders on its own; the server stores one order over every type, archived ones too.
const orders = reactive(Object.fromEntries(LEVELS.map(level => [level, [] as string[]])) as Record<CardType, string[]>)
function resetOrders() {
  for (const level of LEVELS) orders[level] = active(level).map(item => item.id)
}
watch(() => list.value?.items, resetOrders, { immediate: true })
const rows = (level: CardType) => orders[level].flatMap(id => items.value.find(item => item.id === id) ?? [])

async function saveOrder() {
  const ids = [...LEVELS.flatMap(level => orders[level]), ...archived.value.map(item => item.id)]
  try {
    await $fetch(`${base}/order`, { method: 'PUT', body: { ids } })
  } catch {
    failed()
  }
  await refresh()
  // A failed refresh keeps the order the server has, never the unsaved one.
  resetOrders()
}

const announcement = ref('')
const reorders = Object.fromEntries(LEVELS.map(level => [level, useReorder(toRef(orders, level), {
  focusGrip: id => document.querySelector<HTMLElement>(`[data-card-type-row="${id}"] [data-card-type-grip]`)?.focus(),
  drop: from => from.join() === orders[level].join() ? undefined : saveOrder(),
  announce: (step, id) => {
    const name = items.value.find(item => item.id === id)?.name ?? ''
    announcement.value = t(`projects.cardTypes.${step}`, { name, position: orders[level].indexOf(id) + 1, total: orders[level].length })
  }
})])) as Record<CardType, ReturnType<typeof useReorder>>

// Names are checked here and again by the server, which also knows whether one is taken.
const errors = reactive<{ name?: string, pluralName?: string }>({})
function validate(form: CardTypeForm) {
  for (const field of ['name', 'pluralName'] as const) {
    errors[field] = cardTypeNameSchema.safeParse(form[field]).success
      ? undefined
      : t(form[field].trim() ? 'projects.cardTypes.nameTooLong' : 'projects.cardTypes.nameRequired')
  }
  return !errors.name && !errors.pluralName
}
const saving = ref(false)
async function save(form: CardTypeForm, request: () => PromiseLike<unknown>) {
  if (!validate(form) || saving.value) return false
  saving.value = true
  try {
    await request()
    await refresh()
    return true
  } catch (error) {
    if (status(error) === 409) errors.name = t('projects.cardTypes.nameTaken', { name: form.name.trim() })
    else failed()
    return false
  } finally {
    saving.value = false
  }
}
function clearErrors() {
  errors.name = errors.pluralName = undefined
}

const blank = (): CardTypeForm => ({ name: '', pluralName: '', icon: 'circle-dot', color: 'slate', description: '' })
const form = ref(blank())
const level = ref<CardType>('issue')
const creating = ref(false)
function openCreate() {
  form.value = blank()
  level.value = 'issue'
  clearErrors()
  creating.value = true
}
async function create() {
  if (await save(form.value, () => $fetch<CardTypeResponse>(base, { method: 'POST', body: { ...form.value, level: level.value } }))) creating.value = false
}

// The edit view lives in `?type=`, so Back and a reload keep working.
const editing = computed(() => items.value.find(item => item.id === route.query.type))
const draft = ref(blank())
// The parent rules of the type being edited; a collection has none.
const parents = ref<Pick<CardTypeResponse, 'parentTypeIds' | 'parentRequired'>>({ parentTypeIds: null, parentRequired: false })
const parentLevel = computed(() => editing.value && ({ epic: undefined, issue: 'epic', task: 'issue' } as const)[editing.value.level])
const parentChoices = computed(() => parentLevel.value ? active(parentLevel.value) : [])
function toggleParent(id: string, allowed: boolean) {
  // Archived types keep their place in the list: their cards may still take children.
  const every = items.value.filter(item => item.level === parentLevel.value).map(item => item.id)
  const ids = every.filter(other => other === id ? allowed : allowsParent(parents.value, other))
  parents.value.parentTypeIds = ids.length === every.length ? null : ids
}
const parentError = computed(() => parents.value.parentRequired && parents.value.parentTypeIds?.length === 0)
watch(() => editing.value?.id, () => {
  const item = editing.value
  if (!item) return
  draft.value = { name: item.name, pluralName: item.pluralName, icon: item.icon, color: item.color, description: item.description }
  parents.value = { parentTypeIds: item.parentTypeIds, parentRequired: item.parentRequired }
  clearErrors()
}, { immediate: true })
const listLink = { query: { tab: 'types' } }
const close = () => navigateTo(listLink)
async function saveEdit() {
  const item = editing.value!
  if (parentError.value) return
  const body = { ...draft.value, ...(item.level === 'epic' ? {} : parents.value) }
  if (await save(draft.value, () => $fetch<CardTypeResponse>(`${base}/${item.id}`, { method: 'PATCH', body }))) await close()
}

const deleting = ref<CardTypeResponse>()
const deletePending = ref(false)
const deleteOpen = computed({
  get: () => deleting.value !== undefined,
  set: (value) => {
    if (!value && !deletePending.value) deleting.value = undefined
  }
})
async function confirmDelete() {
  const item = deleting.value
  if (!item || deletePending.value) return
  deletePending.value = true
  try {
    await $fetch(`${base}/${item.id}`, { method: 'DELETE' })
  } catch (error) {
    refused(error, item)
  }
  await refresh()
  deleting.value = undefined
  deletePending.value = false
}

const menu = (item: CardTypeResponse) => [
  { label: t('projects.cardTypes.editAction'), icon: 'i-tabler-pencil', to: { query: { tab: 'types', type: item.id } } },
  { label: t('projects.cardTypes.archiveAction'), icon: 'i-tabler-archive', onSelect: () => patch(item, { archived: true }) },
  ...(item.cardCount ? [] : [{ label: t('projects.cardTypes.deleteAction'), icon: 'i-tabler-trash', color: 'error' as const, onSelect: () => deleting.value = item }])
]
</script>

<template>
  <form
    v-if="editing"
    class="flex flex-col gap-5"
    novalidate
    data-card-type-edit
    @submit.prevent="saveEdit"
    @keydown.meta.enter.prevent="saveEdit"
    @keydown.ctrl.enter.prevent="saveEdit"
    @keydown.esc="!$event.defaultPrevented && close()"
  >
    <div class="flex flex-col gap-1">
      <NuxtLink
        :to="listLink"
        class="inline-flex items-center gap-1 self-start text-[13px] text-primary max-sm:min-h-11"
      >
        <UIcon
          name="i-tabler-arrow-left"
          class="size-3.5"
        />
        {{ $t('projects.settings.types') }}
      </NuxtLink>
      <h1 class="flex items-center gap-2 text-[22px] font-semibold">
        <UIcon
          :name="`i-tabler-${editing.icon}`"
          class="size-5 flex-none"
          :style="{ color: `var(--swatch-${editing.color})` }"
        />
        {{ editing.name }}
      </h1>
      <p class="text-[13px] text-muted">
        {{ $t('projects.cardTypes.usedBy', { count: editing.cardCount }, editing.cardCount) }}
      </p>
    </div>
    <section
      aria-labelledby="card-type-details"
      class="flex flex-col gap-3.5 rounded-xl border border-default bg-elevated p-4"
    >
      <h2
        id="card-type-details"
        class="text-sm font-semibold"
      >
        {{ $t('projects.cardTypes.details') }}
      </h2>
      <ProjectsProjectCardTypeFields
        v-model="draft"
        :errors="errors"
      >
        <div class="flex flex-col gap-1.5">
          <span class="text-[13px] font-medium">{{ $t('projects.cardTypes.usedFor') }}</span>
          <span class="flex h-[38px] items-center justify-between gap-2 rounded-lg border border-dashed border-default px-2.5 text-sm text-muted">
            {{ $t(`projects.cardTypes.levels.${editing.level}.usedFor`) }}
            <UIcon
              name="i-tabler-lock"
              class="size-3.5"
            />
          </span>
          <span class="text-xs text-dimmed">{{ $t('projects.cardTypes.usedForFixed') }}</span>
        </div>
      </ProjectsProjectCardTypeFields>
    </section>
    <section
      v-if="parentLevel"
      aria-labelledby="card-type-parent"
      class="flex flex-col gap-3 rounded-xl border border-default bg-elevated p-4"
      data-card-type-parent
    >
      <div>
        <h2
          id="card-type-parent"
          class="text-sm font-semibold"
        >
          {{ $t('projects.cardTypes.parent.title') }}
        </h2>
        <p class="text-xs text-dimmed">
          {{ $t(`projects.cardTypes.parent.hint.${editing.level}`) }}
        </p>
      </div>
      <div
        v-if="parentChoices.length"
        role="group"
        :aria-label="$t('projects.cardTypes.parent.allowed')"
        class="divide-y divide-default rounded-lg border border-default"
      >
        <label
          v-for="choice in parentChoices"
          :key="choice.id"
          class="flex min-h-10 cursor-pointer items-center gap-2.5 px-3 text-sm max-sm:min-h-11"
        >
          <input
            type="checkbox"
            class="accent-(--ui-primary)"
            :checked="allowsParent(parents, choice.id)"
            @change="toggleParent(choice.id, ($event.target as HTMLInputElement).checked)"
          >
          <UIcon
            :name="`i-tabler-${choice.icon}`"
            class="size-4 flex-none"
            :style="{ color: `var(--swatch-${choice.color})` }"
          />
          {{ choice.name }}
        </label>
      </div>
      <div class="flex items-center justify-between gap-3">
        <div>
          <p
            id="card-type-parent-required"
            class="text-[13px] font-medium"
          >
            {{ $t('projects.cardTypes.parent.required') }}
          </p>
          <p class="text-xs text-dimmed">
            {{ $t('projects.cardTypes.parent.requiredHint', { name: editing.name }) }}
          </p>
        </div>
        <USwitch
          v-model="parents.parentRequired"
          :disabled="editing.level === 'task'"
          aria-labelledby="card-type-parent-required"
        />
      </div>
      <p
        v-if="parentError"
        class="text-sm text-error"
        role="alert"
      >
        {{ $t('projects.cardTypes.parent.none') }}
      </p>
    </section>
    <div class="flex justify-end gap-2">
      <UButton
        :to="listLink"
        color="neutral"
        variant="ghost"
      >
        {{ $t('projects.cardTypes.cancel') }}
        <UKbd
          value="escape"
          class="max-sm:hidden"
        />
      </UButton>
      <UButton
        type="submit"
        :loading="saving"
        data-card-type-save
      >
        {{ $t('projects.cardTypes.save') }}
        <span class="flex gap-0.5 max-sm:hidden"><UKbd
          value="meta"
          variant="onPrimary"
        /><UKbd
          value="enter"
          variant="onPrimary"
        /></span>
      </UButton>
    </div>
  </form>

  <div
    v-else
    class="flex flex-col gap-5"
    data-card-types
  >
    <div class="flex flex-wrap items-start gap-4">
      <div class="flex min-w-0 flex-[1_1_300px] flex-col gap-1">
        <h1 class="text-[22px] font-semibold">
          {{ $t('projects.settings.types') }}
        </h1>
        <p class="text-[13px] text-muted">
          {{ $t('projects.cardTypes.intro') }}
        </p>
        <p class="flex items-center gap-1.5 text-xs text-dimmed">
          <UIcon
            name="i-tabler-lock"
            class="size-3.5"
          />
          {{ $t('projects.cardTypes.ownerOnly') }}
        </p>
        <p
          id="card-types-help"
          class="text-xs text-dimmed"
        >
          {{ $t('projects.cardTypes.reorderHint') }}
        </p>
      </div>
      <UButton
        icon="i-tabler-plus"
        aria-haspopup="dialog"
        class="max-sm:h-11"
        data-card-type-new
        @click="openCreate"
      >
        {{ $t('projects.cardTypes.new') }}
      </UButton>
    </div>

    <section
      v-for="value in LEVELS"
      :key="value"
      :aria-labelledby="`card-types-${value}`"
      class="overflow-hidden rounded-xl border border-default bg-elevated"
      :data-card-type-level="value"
    >
      <div class="px-4 py-3">
        <h2
          :id="`card-types-${value}`"
          class="text-sm font-semibold"
        >
          {{ levelName(value) }}
        </h2>
        <p class="text-xs text-dimmed">
          {{ $t(`projects.cardTypes.levels.${value}.hint`) }}
        </p>
      </div>
      <ol :aria-label="$t('projects.cardTypes.listLabel', { level: levelName(value) })">
        <li
          v-for="item in rows(value)"
          :key="item.id"
          class="flex min-h-[50px] items-center gap-2.5 border-t border-default py-2 pr-3 pl-1.5"
          :class="{ 'bg-accented': reorders[value].dragging.value === item.id || reorders[value].lifted.value?.id === item.id }"
          :data-card-type-row="item.id"
          :draggable="reorders[value].dragging.value === item.id || undefined"
          @dragstart="reorders[value].dragStart($event, item.id)"
          @dragend="reorders[value].dragEnd"
          @dragover="reorders[value].dragOver($event, item.id)"
          @drop.prevent
        >
          <button
            type="button"
            class="grid size-7 flex-none cursor-grab place-items-center rounded-md text-dimmed hover:bg-accented focus-visible:outline-2 focus-visible:outline-primary max-sm:size-11"
            :aria-label="$t('projects.cardTypes.reorder', { name: item.name })"
            aria-describedby="card-types-help"
            :aria-pressed="reorders[value].lifted.value?.id === item.id"
            data-card-type-grip
            @mousedown="reorders[value].dragging.value = item.id"
            @keydown="reorders[value].handleKey($event, item.id)"
            @blur="reorders[value].cancelLift"
          >
            <UIcon
              name="i-tabler-grip-vertical"
              class="size-4"
            />
          </button>
          <UIcon
            :name="`i-tabler-${item.icon}`"
            class="size-4 flex-none"
            :style="{ color: `var(--swatch-${item.color})` }"
          />
          <div class="flex min-w-0 flex-1 flex-col">
            <NuxtLink
              :to="{ query: { tab: 'types', type: item.id } }"
              class="truncate text-sm font-medium"
              data-card-type-name
            >{{ item.name }}</NuxtLink>
            <span class="truncate text-xs text-dimmed max-sm:hidden">{{ item.description }}</span>
            <span class="text-xs text-dimmed sm:hidden">{{ count(item) }}</span>
          </div>
          <span class="text-xs whitespace-nowrap text-dimmed tabular-nums max-sm:hidden">{{ count(item) }}</span>
          <div class="flex gap-0.5 max-sm:hidden">
            <UButton
              :to="{ query: { tab: 'types', type: item.id } }"
              icon="i-tabler-pencil"
              color="neutral"
              variant="ghost"
              size="sm"
              :aria-label="$t('projects.cardTypes.edit', { name: item.name })"
            />
            <UButton
              icon="i-tabler-archive"
              color="neutral"
              variant="ghost"
              size="sm"
              :aria-label="$t('projects.cardTypes.archive', { name: item.name })"
              @click="patch(item, { archived: true })"
            />
            <UButton
              v-if="!item.cardCount"
              icon="i-tabler-trash"
              color="error"
              variant="ghost"
              size="sm"
              aria-haspopup="dialog"
              :aria-label="$t('projects.cardTypes.delete', { name: item.name })"
              @click="deleting = item"
            />
          </div>
          <UDropdownMenu :items="menu(item)">
            <UButton
              icon="i-tabler-dots"
              color="neutral"
              variant="ghost"
              class="size-11 justify-center sm:hidden"
              :aria-label="$t('projects.cardTypes.more', { name: item.name })"
            />
          </UDropdownMenu>
        </li>
      </ol>
    </section>

    <section
      v-if="archived.length"
      class="overflow-hidden rounded-xl border border-default bg-elevated"
      data-card-types-archived
    >
      <UButton
        :icon="showArchived ? 'i-tabler-chevron-down' : 'i-tabler-chevron-right'"
        color="neutral"
        variant="ghost"
        block
        class="h-11 justify-start rounded-none"
        :aria-expanded="showArchived"
        @click="showArchived = !showArchived"
      >
        {{ $t('projects.cardTypes.archived') }}
        <span class="text-xs text-dimmed">{{ archived.length }}</span>
      </UButton>
      <template v-if="showArchived">
        <ul>
          <li
            v-for="item in archived"
            :key="item.id"
            class="flex min-h-[50px] items-center gap-2.5 border-t border-default py-2 pr-3 pl-10 max-sm:pl-4"
          >
            <UIcon
              :name="`i-tabler-${item.icon}`"
              class="size-4 flex-none"
              :style="{ color: `var(--swatch-${item.color})` }"
            />
            <div class="flex min-w-0 flex-1 flex-col">
              <span class="truncate text-sm text-muted">{{ item.name }}</span>
              <span class="text-xs text-dimmed">{{ levelName(item.level) }} · {{ count(item) }}</span>
            </div>
            <UButton
              icon="i-tabler-arrow-back-up"
              color="neutral"
              variant="outline"
              size="sm"
              :aria-label="$t('projects.cardTypes.restore', { name: item.name })"
              @click="patch(item, { archived: false })"
            >
              {{ $t('projects.cardTypes.restoreAction') }}
            </UButton>
            <UButton
              icon="i-tabler-trash"
              color="error"
              variant="ghost"
              size="sm"
              aria-haspopup="dialog"
              :class="{ invisible: item.cardCount }"
              :aria-label="$t('projects.cardTypes.delete', { name: item.name })"
              @click="deleting = item"
            />
          </li>
        </ul>
        <p class="border-t border-default px-4 py-3 text-xs text-dimmed">
          {{ $t('projects.cardTypes.archivedHint') }}
        </p>
      </template>
    </section>
    <p
      class="sr-only"
      role="status"
      aria-live="assertive"
      data-card-type-announce
    >
      {{ announcement }}
    </p>

    <UModal
      v-model:open="creating"
      :title="$t('projects.cardTypes.new')"
      :ui="{ content: 'max-w-[560px]' }"
    >
      <template #body>
        <form
          class="flex flex-col gap-4"
          novalidate
          data-card-type-create
          @submit.prevent="create"
        >
          <ProjectsProjectCardTypeFields
            v-model="form"
            :errors="errors"
          >
            <fieldset>
              <legend class="mb-1.5 text-[13px] font-medium">
                {{ $t('projects.cardTypes.usedFor') }}
              </legend>
              <div class="grid gap-1.5 sm:grid-cols-3">
                <label
                  v-for="value in LEVELS"
                  :key="value"
                  class="flex cursor-pointer items-start gap-2.5 rounded-lg border border-default px-3 py-2.5 text-[13px] has-checked:border-primary has-checked:bg-accented"
                >
                  <input
                    v-model="level"
                    type="radio"
                    name="card-type-level"
                    :value="value"
                    class="mt-1 accent-(--ui-primary)"
                  >
                  <span class="flex flex-col">
                    <span class="font-semibold">{{ $t(`projects.cardTypes.levels.${value}.usedFor`) }}</span>
                    <span class="text-xs text-dimmed">{{ $t(`projects.cardTypes.levels.${value}.example`) }}</span>
                  </span>
                </label>
              </div>
            </fieldset>
          </ProjectsProjectCardTypeFields>
          <div class="flex justify-end gap-2">
            <UButton
              color="neutral"
              variant="ghost"
              @click="creating = false"
            >
              {{ $t('projects.cardTypes.cancel') }}
              <UKbd
                value="escape"
                class="max-sm:hidden"
              />
            </UButton>
            <UButton
              type="submit"
              :loading="saving"
              data-card-type-create-submit
            >
              {{ $t('projects.cardTypes.create') }}
              <UKbd
                value="enter"
                variant="onPrimary"
                class="max-sm:hidden"
              />
            </UButton>
          </div>
        </form>
      </template>
    </UModal>

    <UModal
      v-model:open="deleteOpen"
      :title="$t('projects.cardTypes.deleteTitle', { name: deleting?.name ?? '' })"
      :description="$t('projects.cardTypes.deleteDescription')"
      :dismissible="!deletePending"
      :content="{ onCloseAutoFocus: (event: Event) => event.preventDefault() }"
    >
      <template #body>
        <div class="flex justify-end gap-2">
          <UButton
            color="neutral"
            variant="ghost"
            :disabled="deletePending"
            @click="deleting = undefined"
          >
            {{ $t('projects.cardTypes.cancel') }}
          </UButton>
          <UButton
            color="error"
            :loading="deletePending"
            data-card-type-delete-confirm
            @click="confirmDelete"
          >
            {{ $t('projects.cardTypes.deleteConfirm') }}
          </UButton>
        </div>
      </template>
    </UModal>
  </div>
</template>
