<script setup lang="ts">
import type { CardResponse } from '#shared/contracts/card'

const props = defineProps<{ projectId: string }>()
const created = useState<{ key: string, title: string, seq: number } | null>('project-epic-created', () => null)

const open = ref(false)
const dueDate = ref<string | null>(null)
const title = ref('')
const description = ref('')
const describing = ref(false)
const pending = ref(false)
const failed = ref(false)
const button = ref<{ $el: HTMLElement }>()
const descriptionInput = ref<HTMLTextAreaElement>()
const trimmedTitle = computed(() => title.value.trim())

// Focus returns to "New epic" however the popover closes (Escape, outside click or a created epic).
function onCloseAutoFocus(event: Event) {
  event.preventDefault()
  button.value?.$el.focus()
}

// Ignored while typing and with modifiers; each page decides what C does.
const shortcuts = useCharacterShortcut('c', () => {
  open.value = true
})

watch(open, (isOpen) => {
  if (isOpen) return
  dueDate.value = null
  title.value = ''
  description.value = ''
  describing.value = false
  failed.value = false
})

async function showDescription() {
  describing.value = true
  await nextTick()
  descriptionInput.value?.focus()
}

async function create() {
  if (!trimmedTitle.value || pending.value) return
  pending.value = true
  failed.value = false
  try {
    const epic = await postOnce<CardResponse>(`/api/v1/projects/${props.projectId}/epics`, {
      dueDate: dueDate.value,
      title: trimmedTitle.value,
      ...(description.value.trim() ? { description: description.value.trim() } : {})
    })
    created.value = { key: epic.key, title: epic.title, seq: (created.value?.seq ?? 0) + 1 }
    open.value = false
  } catch {
    // Nothing is cleared, so the typed title and description survive a failed create.
    failed.value = true
  } finally {
    pending.value = false
  }
}

function onTitleKeydown(event: KeyboardEvent) {
  if (event.key !== 'Enter') return
  event.preventDefault()
  if (!describing.value || event.ctrlKey || event.metaKey) void create()
}

function onDescriptionKeydown(event: KeyboardEvent) {
  if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey)) return
  event.preventDefault()
  void create()
}
</script>

<template>
  <UPopover
    v-model:open="open"
    :content="{ align: 'end', side: 'bottom', sideOffset: 6, collisionPadding: 12, onCloseAutoFocus }"
    :ui="{ content: 'w-[360px] max-w-[calc(100vw-1.5rem)] p-1 bg-elevated rounded-[10px] shadow-md' }"
  >
    <UButton
      ref="button"
      icon="i-tabler-plus"
      :aria-keyshortcuts="shortcuts ? 'C' : undefined"
      data-epic-new
    >
      <span class="max-lg:sr-only">{{ $t('projects.epics.new') }}</span>
      <UKbd
        v-if="shortcuts"
        value="C"
        variant="onPrimary"
        class="hidden sm:inline-flex"
        aria-hidden="true"
      />
    </UButton>
    <template #content>
      <div
        role="group"
        :aria-label="$t('projects.epics.new')"
        data-epic-create
      >
        <div class="flex min-h-[38px] items-center gap-2.5 px-2">
          <CardTypeIcon type="epic" />
          <input
            v-model="title"
            type="text"
            class="min-w-0 flex-1 bg-transparent text-sm text-highlighted outline-none placeholder:text-dimmed focus-visible:outline-none"
            :aria-label="$t('projects.epics.name')"
            :placeholder="$t('projects.epics.name')"
            maxlength="200"
            :disabled="pending"
            data-epic-title
            @keydown="onTitleKeydown"
          >
        </div>
        <div class="border-t border-default px-1 py-1.5">
          <CardDuePicker
            v-model="dueDate"
            :disabled="pending"
          />
          <button
            v-if="!describing"
            type="button"
            class="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md px-2 text-[13px] text-muted hover:bg-accented focus-visible:outline-2 focus-visible:outline-primary"
            aria-expanded="false"
            data-epic-add-description
            @click="showDescription"
          >
            <UIcon
              name="i-tabler-plus"
              class="size-3.5"
              aria-hidden="true"
            />
            {{ $t('projects.epics.addDescription') }}
          </button>
          <div
            v-else
            class="flex flex-col gap-1 px-1"
          >
            <label
              for="epic-create-description"
              class="text-xs font-medium text-muted"
            >{{ $t('projects.epics.description') }} <span class="font-normal text-dimmed">{{ $t('projects.epics.optional') }}</span></label>
            <textarea
              id="epic-create-description"
              ref="descriptionInput"
              v-model="description"
              rows="4"
              maxlength="10000"
              class="w-full resize-y rounded-md border border-default bg-default px-2 py-1.5 text-[13px] text-highlighted outline-none focus-visible:border-primary"
              :disabled="pending"
              data-epic-description
              @keydown="onDescriptionKeydown"
            />
          </div>
        </div>
        <button
          v-if="trimmedTitle"
          type="button"
          class="flex min-h-[38px] w-full cursor-pointer items-center gap-2.5 rounded-lg bg-tint px-2 text-start text-sm/[21px] text-highlighted shadow-[inset_2px_0_0_var(--ui-primary)] focus-visible:outline-2 focus-visible:outline-primary"
          :disabled="pending"
          data-epic-create-option
          @click="create"
        >
          <UIcon
            name="i-tabler-plus"
            class="size-4 shrink-0 text-primary"
            aria-hidden="true"
          />
          <span class="min-w-0 flex-1 truncate font-medium">{{ $t('projects.epics.createOption', { title: trimmedTitle }) }}</span>
          <kbd
            class="ms-auto shrink-0 rounded-[4px] border border-current px-[5px] text-[11px]/[18px] text-primary"
            aria-hidden="true"
          >{{ describing ? 'Ctrl Enter' : 'Enter' }}</kbd>
        </button>
        <p
          v-if="failed"
          class="px-2 py-2 text-[13px] text-error"
          role="alert"
          data-epic-create-error
        >
          {{ $t('projects.epics.createError') }}
        </p>
      </div>
    </template>
  </UPopover>
</template>
