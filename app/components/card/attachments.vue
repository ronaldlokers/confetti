<script setup lang="ts">
import type { Attachment } from '#shared/contracts/attachment'
import { ATTACHMENT_MAX_BYTES } from '#shared/contracts/attachment'
import { useProjectStore } from '~/stores/project'

const props = defineProps<{ cardKey: string, readOnly: boolean }>()
const store = useProjectStore()
const { t, locale } = useI18n()
const timeZone = useTimeZone()
const mobile = useIsPhone()
const endpoint = `/api/v1/cards/${props.cardKey}/attachments`
const { data, error, refresh } = useLazyFetch<Attachment[]>(endpoint, { server: false, watch: [() => store.liveVersion] })

const icons: Record<string, string> = {
  pdf: 'i-tabler-file-type-pdf',
  zip: 'i-tabler-file-zip',
  xls: 'i-tabler-file-spreadsheet',
  xlsx: 'i-tabler-file-spreadsheet',
  csv: 'i-tabler-file-spreadsheet',
  doc: 'i-tabler-file-text',
  docx: 'i-tabler-file-text',
  txt: 'i-tabler-file-text',
  png: 'i-tabler-photo',
  jpg: 'i-tabler-photo',
  jpeg: 'i-tabler-photo',
  gif: 'i-tabler-photo',
  webp: 'i-tabler-photo'
}
const icon = (name: string) => icons[name.split('.').pop()!.toLowerCase()] ?? 'i-tabler-file'

function size(bytes: number) {
  const [value, unit] = bytes < 1024 ? [bytes, 'byte'] : bytes < 1024 ** 2 ? [bytes / 1024, 'kilobyte'] : [bytes / 1024 ** 2, 'megabyte']
  return new Intl.NumberFormat(locale.value, { style: 'unit', unit, maximumFractionDigits: 1 }).format(value)
}

const uploads = ref<{ id: number, name: string, size: number, percent: number, cancel: () => void }[]>([])
const tooLarge = ref<{ name: string, size: number }[]>([])
const failure = ref('')
let nextId = 0

async function changed() {
  store.activityVersion++
  await refresh()
}

// XMLHttpRequest rather than $fetch: only it reports upload progress.
function upload(file: File) {
  if (file.size > ATTACHMENT_MAX_BYTES) {
    tooLarge.value.push({ name: file.name, size: file.size })
    return
  }
  const id = nextId++
  const request = new XMLHttpRequest()
  const done = () => uploads.value = uploads.value.filter(item => item.id !== id)
  uploads.value.unshift({ id, name: file.name, size: file.size, percent: 0, cancel: () => request.abort() })
  request.upload.onprogress = (event) => {
    const item = uploads.value.find(item => item.id === id)
    if (item && event.lengthComputable) item.percent = Math.round(event.loaded / event.total * 100)
  }
  request.onabort = done
  request.onloadend = async () => {
    // Status 0 after abort() is the user's own cancel, already handled.
    if (!uploads.value.some(item => item.id === id)) return
    if (request.status === 201) await changed()
    else failure.value = message(request.responseText) || t('cards.attachments.failed')
    done()
  }
  request.open('POST', `${endpoint}?name=${encodeURIComponent(file.name)}`)
  request.setRequestHeader('content-type', 'application/octet-stream')
  request.send(file)
}

function message(body: string) {
  try {
    return (JSON.parse(body) as { error?: { message?: string } }).error?.message
  } catch {
    return undefined
  }
}

function add(files: FileList | null | undefined) {
  failure.value = ''
  tooLarge.value = []
  for (const file of files ?? []) upload(file)
}

const input = useTemplateRef('input')
function chosen() {
  add(input.value?.files)
  input.value!.value = ''
}

const dragging = ref(false)
const dragsFiles = (event: DragEvent) => !props.readOnly && !!event.dataTransfer?.types.includes('Files')
function dragover(event: DragEvent) {
  if (!dragsFiles(event)) return
  event.preventDefault()
  dragging.value = true
}
// Not a count of enters and leaves: the drop zone replaces the list, and a removed row never reports leaving.
function dragleave(event: DragEvent) {
  if (!(event.currentTarget as Node).contains(event.relatedTarget as Node | null)) dragging.value = false
}
function drop(event: DragEvent) {
  if (!dragsFiles(event)) return
  event.preventDefault()
  dragging.value = false
  add(event.dataTransfer!.files)
}

const deleting = ref<Attachment>()
const confirming = ref(false)
const pending = ref(false)
function confirmDelete(item: Attachment) {
  deleting.value = item
  confirming.value = true
}
async function remove() {
  if (pending.value) return
  pending.value = true
  failure.value = ''
  try {
    await $fetch(`${endpoint}/${deleting.value!.id}`, { method: 'DELETE' })
    await changed()
  } catch (cause) {
    failure.value = (cause as { data?: { error?: { message?: string } } }).data?.error?.message || t('cards.attachments.failed')
  } finally {
    pending.value = false
    confirming.value = false
  }
}

const items = computed(() => data.value ?? [])
const iconButton = 'size-11 shrink-0 justify-center p-0 text-dimmed md:size-7'
</script>

<template>
  <section
    class="flex min-w-0 flex-col gap-2.5"
    :aria-label="t('cards.attachments.heading')"
    @dragenter="dragover"
    @dragover="dragover"
    @dragleave="dragleave"
    @drop="drop"
  >
    <div class="flex min-h-[30px] items-center gap-2.5">
      <h2 class="text-xs/[18px] font-semibold tracking-[0.06em] text-dimmed uppercase">
        {{ t('cards.attachments.heading') }}
      </h2>
      <span
        v-if="items.length"
        class="text-xs text-dimmed tabular-nums"
      >{{ items.length }}</span>
      <span class="flex-1" />
      <template v-if="!readOnly">
        <span class="hidden text-xs text-dimmed md:inline">{{ t('cards.attachments.limit') }}</span>
        <button
          type="button"
          class="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-[10px] border border-default bg-elevated px-3 text-[13px] font-medium text-highlighted hover:border-accented md:h-[30px] md:rounded-lg"
          @click="input?.click()"
        >
          <UIcon
            name="i-tabler-upload"
            class="size-3.5"
          />
          {{ t('cards.attachments.upload') }}
        </button>
        <input
          ref="input"
          type="file"
          multiple
          class="hidden"
          @change="chosen"
        >
      </template>
    </div>

    <div
      v-for="(file, index) in tooLarge"
      :key="index"
      role="alert"
      class="flex items-start gap-2.5 rounded-xl border border-error p-3"
    >
      <UIcon
        name="i-tabler-alert-square-rounded-filled"
        class="size-[18px] shrink-0 text-error"
      />
      <div class="min-w-0 flex-1 text-[13px]">
        <p class="font-semibold wrap-anywhere text-highlighted">
          {{ t('cards.attachments.tooLarge', { name: file.name }) }}
        </p>
        <p class="text-muted">
          {{ t('cards.attachments.tooLargeDetail', { size: size(file.size) }) }}
        </p>
      </div>
      <UButton
        color="neutral"
        variant="ghost"
        icon="i-tabler-x"
        :class="iconButton"
        :aria-label="t('cards.attachments.dismiss')"
        @click="tooLarge.splice(index, 1)"
      />
    </div>

    <div
      v-if="dragging"
      class="pointer-events-none flex h-[226px] flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-primary bg-primary/10 px-4 text-center"
    >
      <UIcon
        name="i-tabler-cloud-upload"
        class="size-7 text-primary"
      />
      <p class="text-sm font-semibold text-highlighted">
        {{ t('cards.attachments.drop', { key: cardKey }) }}
      </p>
      <p class="text-[13px] text-muted">
        {{ t('cards.attachments.dropDetail') }}
      </p>
    </div>
    <template v-else-if="data || uploads.length">
      <ul
        v-if="items.length || uploads.length"
        class="divide-y divide-default rounded-xl border border-default bg-elevated"
      >
        <li
          v-for="item in uploads"
          :key="item.id"
          class="flex min-h-14 items-center gap-3 py-2 ps-3 pe-2"
        >
          <span class="flex size-9 shrink-0 items-center justify-center rounded-lg bg-accented text-muted">
            <UIcon
              :name="icon(item.name)"
              class="size-[18px]"
            />
          </span>
          <div class="flex min-w-0 flex-1 flex-col gap-1">
            <span class="truncate text-sm font-medium text-highlighted">{{ item.name }}</span>
            <div class="flex items-center gap-2.5">
              <div
                role="progressbar"
                :aria-label="t('cards.attachments.uploading', { name: item.name })"
                :aria-valuenow="item.percent"
                aria-valuemin="0"
                aria-valuemax="100"
                class="h-1.5 max-w-[220px] flex-1 overflow-hidden rounded-full bg-accented"
              >
                <div
                  class="h-full bg-primary"
                  :style="{ width: `${item.percent}%` }"
                />
              </div>
              <span class="text-xs text-muted tabular-nums">{{ t('cards.attachments.progress', { percent: item.percent, size: size(item.size) }) }}</span>
            </div>
          </div>
          <UButton
            color="neutral"
            variant="ghost"
            icon="i-tabler-x"
            :class="iconButton"
            :aria-label="t('cards.attachments.cancel', { name: item.name })"
            @click="item.cancel()"
          />
        </li>
        <li
          v-for="item in items"
          :key="item.id"
          class="flex min-h-14 items-center gap-3 py-2 ps-3 pe-2"
        >
          <span class="flex size-9 shrink-0 items-center justify-center rounded-lg bg-accented text-muted">
            <UIcon
              :name="icon(item.name)"
              class="size-[18px]"
            />
          </span>
          <div class="flex min-w-0 flex-1 flex-col gap-0.5">
            <a
              :href="`${endpoint}/${item.id}`"
              :download="item.name"
              :title="item.name"
              class="truncate text-sm font-medium text-highlighted hover:underline"
            >{{ item.name }}</a>
            <span class="text-xs text-muted">{{ size(item.size) }} · {{ item.uploadedBy.name }}, {{ formatDate(item.createdAt, locale, timeZone) }}</span>
          </div>
          <a
            :href="`${endpoint}/${item.id}`"
            :download="item.name"
            :aria-label="t('cards.attachments.download', { name: item.name })"
            :title="t('cards.attachments.downloadTitle')"
            class="inline-flex size-11 shrink-0 items-center justify-center rounded-md text-dimmed hover:bg-accented md:size-7"
          >
            <UIcon
              name="i-tabler-download"
              class="size-4 md:size-3.5"
            />
          </a>
          <UButton
            v-if="!readOnly"
            color="neutral"
            variant="ghost"
            icon="i-tabler-trash"
            :class="iconButton"
            :ui="{ leadingIcon: 'size-4 md:size-3.5' }"
            :aria-label="t('cards.attachments.delete', { name: item.name })"
            :title="t('cards.attachments.deleteTitle')"
            @click="confirmDelete(item)"
          />
        </li>
      </ul>
      <p
        v-else
        class="rounded-xl border border-default bg-elevated px-4 py-3.5 text-[13px] text-muted"
      >
        {{ t(readOnly ? 'cards.attachments.none' : 'cards.attachments.empty') }}
      </p>
    </template>
    <p
      v-if="error || failure"
      role="alert"
      class="text-sm text-error"
    >
      {{ failure || t('cards.attachments.loadError') }}
    </p>

    <UDrawer
      v-if="mobile"
      v-model:open="confirming"
      :title="t('cards.attachments.confirmTitle', { name: deleting?.name })"
      :description="t('cards.attachments.confirmText')"
      :ui="{ content: 'rounded-t-[18px] bg-elevated' }"
    >
      <template #content>
        <div class="flex flex-col gap-3 px-4 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <div class="flex items-start justify-between gap-2">
            <h3 class="text-base font-semibold wrap-anywhere text-highlighted">
              {{ t('cards.attachments.confirmTitle', { name: deleting?.name }) }}
            </h3>
            <UButton
              color="neutral"
              variant="ghost"
              icon="i-tabler-x"
              :class="iconButton"
              :aria-label="t('cards.attachments.close')"
              @click="confirming = false"
            />
          </div>
          <p class="text-sm text-muted">
            {{ t('cards.attachments.confirmText') }}
          </p>
          <div class="grid grid-cols-2 gap-2">
            <UButton
              color="neutral"
              variant="outline"
              class="h-12 justify-center"
              @click="confirming = false"
            >
              {{ t('cards.attachments.keep') }}
            </UButton>
            <UButton
              color="error"
              class="h-12 justify-center"
              :loading="pending"
              @click="remove"
            >
              {{ t('cards.attachments.confirm') }}
            </UButton>
          </div>
        </div>
      </template>
    </UDrawer>
    <UModal
      v-else
      v-model:open="confirming"
      :title="t('cards.attachments.confirmTitle', { name: deleting?.name })"
      :description="t('cards.attachments.confirmText')"
      :dismissible="!pending"
      :ui="{ title: 'pe-8 wrap-anywhere' }"
    >
      <template #body>
        <div class="flex justify-end gap-2">
          <UButton
            color="neutral"
            variant="ghost"
            @click="confirming = false"
          >
            {{ t('cards.attachments.keep') }}
          </UButton>
          <UButton
            color="error"
            :loading="pending"
            @click="remove"
          >
            {{ t('cards.attachments.confirm') }}
          </UButton>
        </div>
      </template>
    </UModal>
  </section>
</template>
