<script setup lang="ts">
import { DEFAULT_LABEL_COLOR, LABEL_COLORS, type LabelColor } from '#shared/constants/project'
import { labelNameSchema, type LabelListResponse, type LabelResponse } from '#shared/contracts/label'

const props = defineProps<{ projectId: string }>()
const { t } = useI18n()
const toast = useToast()
const base = `/api/v1/projects/${props.projectId}/labels`
const { data: list, refresh } = await useFetch<LabelListResponse>(base, { query: { archived: 'true' } })
const active = computed(() => list.value?.items.filter(item => !item.archived) ?? [])
const archived = computed(() => list.value?.items.filter(item => item.archived) ?? [])

const isConflict = (error: unknown) => (error as { statusCode?: number })?.statusCode === 409
// The same rules as the API; only picks the message.
function nameError(name: string) {
  if (labelNameSchema.safeParse(name).success) return undefined
  return t(name.trim() ? 'projects.labels.nameTooLong' : 'projects.labels.nameRequired')
}

const newName = ref('')
const newColor = ref<LabelColor>(DEFAULT_LABEL_COLOR)
const createError = ref<string>()
const creating = ref(false)

async function create() {
  createError.value = nameError(newName.value)
  if (createError.value || creating.value) return
  creating.value = true
  try {
    await $fetch(base, { method: 'POST', body: { name: newName.value, color: newColor.value } })
    newName.value = ''
    newColor.value = DEFAULT_LABEL_COLOR
    await refresh()
  } catch (error) {
    if (isConflict(error)) createError.value = t('projects.labels.nameTaken', { name: newName.value.trim() })
    else toast.add({ title: t('projects.labels.error'), description: t('projects.labels.errorDescription'), color: 'error' })
  } finally {
    creating.value = false
  }
}

// One name is edited at a time, in place. Enter or leaving the field saves, Escape cancels.
const renaming = ref<{ id: string, name: string, original: string, error?: string }>()
const saving = ref(false)

async function startRename(item: LabelResponse) {
  renaming.value = { id: item.id, name: item.name, original: item.name }
  await nextTick()
  document.querySelector<HTMLInputElement>(`[data-label-row="${item.id}"] [data-label-name]`)?.select()
}

async function stopRename() {
  const current = renaming.value
  renaming.value = undefined
  if (!current) return
  await nextTick()
  document.querySelector<HTMLElement>(`[data-label-row="${current.id}"] [data-label-rename]`)?.focus()
}

async function saveRename() {
  const current = renaming.value
  if (!current || saving.value) return
  if (current.name.trim() === current.original) return stopRename()
  current.error = nameError(current.name)
  if (current.error) return
  saving.value = true
  try {
    await $fetch(`${base}/${current.id}`, { method: 'PATCH', body: { name: current.name } })
    await refresh()
    await stopRename()
  } catch (error) {
    if (isConflict(error)) current.error = t('projects.labels.nameTaken', { name: current.name.trim() })
    else toast.add({ title: t('projects.labels.error'), description: t('projects.labels.errorDescription'), color: 'error' })
  } finally {
    saving.value = false
  }
}

// The row whose palette popover is open; picking a colour saves it at once.
const colorOpen = ref<string>()

async function recolor(item: LabelResponse, color: LabelColor) {
  colorOpen.value = undefined
  if (color === item.color) return
  try {
    await $fetch(`${base}/${item.id}`, { method: 'PATCH', body: { color } })
    await refresh()
  } catch {
    toast.add({ title: t('projects.labels.error'), description: t('projects.labels.errorDescription'), color: 'error' })
  }
}

async function setArchived(item: LabelResponse, value: boolean) {
  try {
    await $fetch(`${base}/${item.id}`, { method: 'PATCH', body: { archived: value } })
    await refresh()
  } catch {
    toast.add({ title: t('projects.labels.error'), description: t('projects.labels.errorDescription'), color: 'error' })
    return
  }
  if (!value) return
  // Archiving asks nothing; Undo restores it.
  toast.add({
    title: t('projects.labels.archived', { name: item.name }),
    description: t('projects.labels.staysOn', { count: item.cardCount }, item.cardCount),
    icon: 'i-tabler-archive',
    actions: [{ label: t('projects.labels.undo'), icon: 'i-tabler-arrow-back-up', color: 'neutral', variant: 'outline', onClick: () => setArchived(item, false) }]
  })
}

const swatch = (color: LabelColor) => ({ backgroundColor: `var(--swatch-${color})` })
</script>

<template>
  <div class="flex flex-col gap-6">
    <form
      class="flex flex-wrap items-start gap-4 rounded-xl border border-default bg-elevated p-4"
      :aria-label="$t('projects.labels.create')"
      novalidate
      data-label-create
      @submit.prevent="create"
    >
      <div class="flex flex-[1_1_200px] flex-col gap-1.5">
        <label
          for="label-new-name"
          class="text-[13px] font-medium"
        >{{ $t('projects.labels.name') }}</label>
        <input
          id="label-new-name"
          v-model="newName"
          autocomplete="off"
          :placeholder="$t('projects.labels.namePlaceholder')"
          :aria-invalid="!!createError"
          aria-describedby="label-new-name-error"
          class="h-[38px] rounded-lg border border-default bg-default px-2.5 text-sm text-highlighted aria-invalid:border-error"
          data-label-new-name
          @input="createError = undefined"
        >
        <span
          id="label-new-name-error"
          role="alert"
          class="text-xs text-error empty:hidden"
          data-label-new-name-error
        >{{ createError }}</span>
      </div>
      <fieldset class="flex flex-col gap-1.5">
        <legend class="mb-1.5 p-0 text-[13px] font-medium">
          {{ $t('projects.labels.color') }}
        </legend>
        <ProjectsLabelSwatches
          v-model="newColor"
          name="label-new-color"
        />
      </fieldset>
      <UButton
        type="submit"
        class="mt-6"
        :loading="creating"
        data-label-create-submit
      >
        {{ $t('projects.labels.create') }}
      </UButton>
    </form>

    <div
      v-if="!list?.items.length"
      class="flex flex-col items-center gap-2 rounded-xl border border-dashed border-default px-6 py-14 text-center"
      data-labels-empty
    >
      <UIcon
        name="i-tabler-tag"
        class="size-6 text-dimmed"
      />
      <b class="text-[15px] font-semibold">{{ $t('projects.labels.emptyTitle') }}</b>
      <span class="max-w-95 text-[13px] text-muted">{{ $t('projects.labels.emptyDescription') }}</span>
    </div>

    <template v-else>
      <section
        aria-labelledby="labels-active"
        class="overflow-hidden rounded-xl border border-default bg-elevated"
        data-labels-active
      >
        <h2
          id="labels-active"
          class="px-4 py-3 text-[13px] font-semibold"
        >
          {{ $t('projects.labels.active') }} <span class="font-normal text-dimmed">· {{ active.length }}</span>
        </h2>
        <div
          v-for="item in active"
          :key="item.id"
          class="flex min-h-13 flex-wrap items-center gap-3 border-t border-default px-4 py-2"
          :data-label-row="item.id"
        >
          <UPopover
            :open="colorOpen === item.id"
            @update:open="open => colorOpen = open ? item.id : undefined"
          >
            <button
              type="button"
              class="grid size-7 shrink-0 cursor-pointer place-items-center rounded-md hover:bg-accented"
              :aria-label="$t('projects.labels.colorOf', { name: item.name })"
              data-label-color
            >
              <span
                class="size-3 rounded-[3px]"
                :style="swatch(item.color)"
                data-label-swatch
              />
            </button>
            <template #content>
              <div
                role="group"
                :aria-label="$t('projects.labels.colorOf', { name: item.name })"
                class="flex flex-wrap gap-1.5 p-2"
                data-label-palette
              >
                <button
                  v-for="color in LABEL_COLORS"
                  :key="color"
                  type="button"
                  class="grid size-6 cursor-pointer place-items-center rounded-full aria-pressed:ring-2 aria-pressed:ring-(--ui-text-highlighted) aria-pressed:ring-offset-2 aria-pressed:ring-offset-(--ui-bg)"
                  :aria-label="$t(`projects.labels.colors.${color}`)"
                  :aria-pressed="color === item.color"
                  @click="recolor(item, color)"
                >
                  <span
                    class="size-4.5 rounded-full"
                    :style="swatch(color)"
                  />
                </button>
              </div>
            </template>
          </UPopover>
          <form
            v-if="renaming?.id === item.id"
            class="flex flex-[1_1_260px] flex-col gap-1.5"
            novalidate
            @submit.prevent="saveRename"
          >
            <label
              :for="`label-name-${item.id}`"
              class="sr-only"
            >{{ $t('projects.labels.name') }}</label>
            <input
              :id="`label-name-${item.id}`"
              v-model="renaming.name"
              autocomplete="off"
              :aria-invalid="!!renaming.error"
              :aria-describedby="`label-name-${item.id}-error`"
              class="-ml-2.5 h-[34px] max-w-80 rounded-lg border border-default bg-default px-2.5 text-sm font-medium text-highlighted aria-invalid:border-error"
              data-label-name
              @input="renaming.error = undefined"
              @keydown.esc.prevent="stopRename"
              @blur="saveRename"
            >
            <span
              :id="`label-name-${item.id}-error`"
              role="alert"
              class="text-xs text-error empty:hidden"
              data-label-name-error
            >{{ renaming.error }}</span>
          </form>
          <button
            v-else
            type="button"
            class="group flex min-w-0 flex-1 cursor-text items-center gap-1.5 text-left text-sm font-medium"
            :aria-label="$t('projects.labels.renameOf', { name: item.name })"
            data-label-rename
            @click="startRename(item)"
          >
            <span
              class="truncate"
              data-label-name-text
            >{{ item.name }}</span>
            <UIcon
              name="i-tabler-pencil"
              class="size-3.5 shrink-0 text-dimmed opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"
            />
          </button>
          <span class="min-w-14 text-xs text-dimmed">{{ $t('projects.labels.cardCount', { count: item.cardCount }, item.cardCount) }}</span>
          <UTooltip :text="$t('projects.labels.archive')">
            <UButton
              icon="i-tabler-archive"
              color="neutral"
              variant="ghost"
              size="sm"
              :aria-label="$t('projects.labels.archiveOf', { name: item.name })"
              data-label-archive
              @click="setArchived(item, true)"
            />
          </UTooltip>
        </div>
      </section>

      <section
        aria-labelledby="labels-archived"
        class="overflow-hidden rounded-xl border border-default"
        data-labels-archived
      >
        <h2
          id="labels-archived"
          class="px-4 py-3 text-[13px] font-semibold"
        >
          {{ $t('projects.labels.archivedTitle') }} <span class="font-normal text-dimmed">· {{ archived.length }}</span>
        </h2>
        <div
          v-for="item in archived"
          :key="item.id"
          class="flex min-h-13 flex-wrap items-center gap-3 border-t border-default px-4 py-2"
          :data-label-row="item.id"
        >
          <span class="inline-flex flex-1 items-center gap-2 text-sm font-medium text-muted">
            <span
              class="size-3 shrink-0 rounded-[3px] opacity-60"
              :style="swatch(item.color)"
            />
            <span data-label-name-text>{{ item.name }}</span>
          </span>
          <span class="text-xs text-dimmed">{{ $t('projects.labels.archivedStaysOn', { count: item.cardCount }, item.cardCount) }}</span>
          <UButton
            color="neutral"
            variant="outline"
            :aria-label="$t('projects.labels.restoreOf', { name: item.name })"
            data-label-restore
            @click="setArchived(item, false)"
          >
            {{ $t('projects.labels.restore') }}
          </UButton>
        </div>
      </section>
    </template>
  </div>
</template>
