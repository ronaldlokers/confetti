<script setup lang="ts">
import { COMMENT_BODY_MAX_LENGTH } from '#shared/constants/card'
import type { CardTimelineResponse } from '#shared/contracts/card-timeline'
import type { CommentResponse } from '#shared/contracts/comment'
import { authClient } from '~~/lib/auth-client'
import { useProjectStore } from '~/stores/project'

// The card's timeline: activity and comments merged newest first on one rail, under the comment box. Comment Markdown goes through the
// description renderer; only the author sees edit and delete; a deleted comment stays as a tombstone. Drafts
// survive failed saves.
// The comment box shows in every view but Activity. readOnly (an archived card): no comment box, and the fieldset disables comment actions and reactions.
const props = defineProps<{ cardKey: string, projectId: string, subject: ActivitySubject, panel?: boolean, readOnly?: boolean }>()
const { t, locale } = useI18n()
const timeZone = useTimeZone()
const { role } = useProjectAccess()
const toast = useToast()
const session = await authClient.useSession(useFetch)
const userId = computed(() => session.data.value?.user.id)
const userName = computed(() => session.data.value?.user.name ?? '')

const base = computed(() => `/api/v1/cards/${encodeURIComponent(props.cardKey)}/comments`)
// server: false keeps SSR from waiting on it inside the backlog and board panels (hydration mismatch).
const store = useProjectStore()
const { data: comments, status } = useFetch<CommentResponse[]>(base, { lazy: true, server: false, watch: [() => store.liveVersion] })
// Refetch after every successful card mutation; the server writes the event, so it has to be read back.
const { data: events, status: eventsStatus } = useFetch<CardTimelineResponse>(
  () => `/api/v1/cards/${encodeURIComponent(props.cardKey)}/events`,
  { lazy: true, server: false, watch: [() => store.activityVersion, () => store.liveVersion] }
)

// The view lives in the URL (?timeline=), so it survives a reload; mixed is the default and stays out of it.
const route = useRoute()
const view = computed(() => timelineView(route.query.timeline))
function selectView(next: TimelineView) {
  void navigateTo({ query: { ...route.query, timeline: next === 'mixed' ? undefined : next } }, { replace: true })
}
const items = computed(() => comments.value && events.value
  ? mergeTimeline(buildActivity(events.value, props.subject), comments.value, view.value)
  : undefined)
// The merged assignment lines opened up into their single changes.
const opened = ref(new Set<string>())
function toggleChanges(id: string) {
  if (!opened.value.delete(id)) opened.value.add(id)
}
const failed = computed(() => status.value === 'error' || eventsStatus.value === 'error')

// A link to a comment (a notification's) scrolls to it once it is there. Without it, a deleted one, the page stays at the top.
const jumpedTo = ref<string>()
let jumpEnds: ReturnType<typeof setTimeout> | undefined
// The link already followed, so a refresh of the timeline does not jump again.
let followed = ''
watch([() => route.hash, items], ([hash]) => {
  if (hash === followed) return
  followed = ''
  const id = commentIdOf(hash)
  const comment = id && document.querySelector<HTMLElement>(`[data-comment="${id}"]`)
  if (!comment) return
  followed = hash
  comment.scrollIntoView({ block: 'center' })
  comment.focus({ preventScroll: true })
  jumpedTo.value = id
  clearTimeout(jumpEnds)
  jumpEnds = setTimeout(() => (jumpedTo.value = undefined), 2500)
}, { flush: 'post' })
onBeforeUnmount(() => clearTimeout(jumpEnds))

function validate(body: string) {
  if (!body.trim()) return t('cards.comments.errors.blank')
  if (body.length > COMMENT_BODY_MAX_LENGTH) return t('cards.comments.errors.tooLong', { max: COMMENT_BODY_MAX_LENGTH })
}

function replace(comment: CommentResponse) {
  comments.value = comments.value?.map(existing => existing.id === comment.id ? comment : existing)
}

const draft = ref('')
const draftError = ref<string>()
const posting = ref(false)

async function add() {
  draftError.value = validate(draft.value)
  if (draftError.value || posting.value) return
  posting.value = true
  try {
    const comment = await postOnce<CommentResponse>(base.value, { body: draft.value })
    // A live update may have brought it in already.
    comments.value = [...(comments.value ?? []).filter(existing => existing.id !== comment.id), comment]
    draft.value = ''
    void store.refreshWatchers(props.cardKey)
  } catch {
    draftError.value = t('cards.comments.errors.save')
  } finally {
    posting.value = false
  }
}

const editingId = ref<string>()
const editDraft = ref('')
const editError = ref<string>()
const saving = ref(false)

function startEditing(comment: CommentResponse) {
  editingId.value = comment.id
  editDraft.value = comment.body ?? ''
  editError.value = undefined
}

function stopEditing() {
  const id = editingId.value
  editingId.value = undefined
  void nextTick(() => document.querySelector<HTMLElement>(`[data-comment-edit="${id}"]`)?.focus())
}

async function saveEdit(comment: CommentResponse) {
  editError.value = validate(editDraft.value)
  if (editError.value || saving.value) return
  if (editDraft.value === comment.body) return stopEditing()
  saving.value = true
  try {
    replace(await $fetch<CommentResponse>(`${base.value}/${comment.id}`, { method: 'PATCH', body: { body: editDraft.value } }))
    stopEditing()
  } catch {
    editError.value = t('cards.comments.errors.save')
  } finally {
    saving.value = false
  }
}

const deletingId = ref<string>()
const deleting = ref(false)

async function confirmDelete() {
  if (!deletingId.value || deleting.value) return
  deleting.value = true
  try {
    replace(await $fetch<CommentResponse>(`${base.value}/${deletingId.value}`, { method: 'DELETE' }))
    deletingId.value = undefined
    void store.refreshWatchers(props.cardKey)
  } catch {
    toast.add({ title: t('cards.comments.errors.delete'), color: 'error' })
  } finally {
    deleting.value = false
  }
}

const deleteOpen = computed({
  get: () => !!deletingId.value,
  set: (open) => {
    if (!open) deletingId.value = undefined
  }
})
</script>

<template>
  <section
    aria-labelledby="card-timeline-heading"
    class="min-w-0"
    data-card-comments
    data-card-activity
  >
    <div
      class="flex flex-wrap items-center justify-between gap-3"
      :class="panel ? 'mb-2' : 'mb-4'"
    >
      <h2
        id="card-timeline-heading"
        class="text-xs/[18px] font-semibold tracking-[0.06em] text-dimmed uppercase"
      >
        {{ $t('cards.timeline.heading') }}
      </h2>
      <div
        role="group"
        :aria-label="$t('cards.timeline.views')"
        class="flex gap-0.5 rounded-lg bg-accented p-[3px]"
      >
        <button
          v-for="option in TIMELINE_VIEWS"
          :key="option"
          type="button"
          class="tap-target h-7 cursor-pointer rounded-md px-3 text-xs font-medium text-muted hover:text-highlighted focus-visible:outline-2 focus-visible:outline-primary aria-pressed:bg-elevated aria-pressed:text-highlighted aria-pressed:ring aria-pressed:ring-(--ui-border)"
          :aria-pressed="view === option"
          :data-timeline-view="option"
          @click="selectView(option)"
        >
          {{ $t(`cards.timeline.view.${option}`) }}
        </button>
      </div>
    </div>
    <div
      v-if="!items && !failed"
      class="space-y-3"
      aria-live="polite"
    >
      <USkeleton class="h-5 w-3/4" />
    </div>
    <p
      v-else-if="!items"
      role="alert"
      class="text-[13px] text-dimmed"
    >
      {{ $t('cards.timeline.loadError') }}
    </p>
    <template v-else>
      <p
        v-if="view !== 'activity' && role === 'viewer'"
        class="mb-4 flex items-center gap-2 rounded-xl border border-dashed border-default px-3.5 py-2.5 text-[13px] text-dimmed"
        data-viewer-note
      >
        <UIcon
          name="i-tabler-lock"
          class="size-3.5"
        />
        {{ $t('projects.roles.viewerComments') }}
      </p>
      <div
        v-if="view !== 'activity' && !readOnly"
        class="mb-4 flex gap-3.5"
        data-comment-composer
      >
        <UAvatar
          :text="initials(userName)"
          alt=""
          aria-hidden="true"
          class="size-7 flex-none"
          :style="{ background: avatarColor(userName) }"
          :ui="{ fallback: 'text-[11px] font-semibold text-on-solid' }"
        />
        <div
          class="min-w-0 flex-1 overflow-hidden rounded-xl border bg-elevated"
          :class="draftError ? 'border-error' : 'border-default'"
        >
          <!-- Capture: the editor binds Mod-Enter to a line break. -->
          <CardDescriptionEditor
            v-model="draft"
            :label="$t('cards.comments.addLabel')"
            :placeholder="$t('cards.comments.placeholder')"
            :error-id="draftError ? 'comment-add-error' : undefined"
            compact
            :project-id="props.projectId"
            :card-key="props.cardKey"
            data-comment-input
            @keydown.capture.meta.enter.prevent.stop="add"
            @keydown.capture.ctrl.enter.prevent.stop="add"
          />
          <div class="flex flex-wrap items-center justify-end gap-2 border-t border-default bg-accented py-2 ps-3.5 pe-2.5">
            <p
              v-if="draftError"
              id="comment-add-error"
              class="me-auto text-[13px] text-error"
            >
              {{ draftError }}
            </p>
            <CardEditorHint v-else />
            <UButton
              :loading="posting"
              size="sm"
              data-comment-add
              @click="add"
            >
              {{ $t('cards.comments.add') }}
              <UKbd
                value="meta"
                variant="onPrimary"
                aria-hidden="true"
              />
              <UKbd
                value="enter"
                variant="onPrimary"
                aria-hidden="true"
              />
            </UButton>
          </div>
        </div>
      </div>
      <fieldset
        class="contents"
        :disabled="readOnly"
      >
        <ol
          v-if="items.length"
          class="relative flex flex-col gap-3.5 before:absolute before:inset-y-3.5 before:left-[13.5px] before:w-px before:bg-(--ui-border)"
        >
          <template
            v-for="item in items"
            :key="item.id"
          >
            <!-- A merged run keeps its own line; its single changes open below it. -->
            <CardActivityEntry
              v-if="item.kind === 'activity'"
              :actor="item.entry.actor"
              :agent="item.entry.agent"
              :app="item.entry.app"
              :icon="item.entry.icon"
              :tone="item.entry.tone"
              :keypath="`cards.activity.${item.entry.key}`"
              :params="item.entry.params"
              :count="item.entry.count"
              :people="item.entry.people"
              :datetime="item.entry.occurredAt"
              :time="formatDate(item.entry.occurredAt, locale, timeZone)"
              class="relative"
            >
              <template
                v-if="item.entry.changes"
                #more
              >
                ·
                <button
                  type="button"
                  class="tap-target cursor-pointer rounded text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-primary"
                  :aria-expanded="opened.has(item.id)"
                  data-activity-changes
                  @click="toggleChanges(item.id)"
                >
                  {{ $t(opened.has(item.id) ? 'cards.activity.hideChanges' : 'cards.activity.showChanges') }}
                </button>
              </template>
            </CardActivityEntry>
            <template v-if="item.kind === 'activity' && item.entry.changes && opened.has(item.id)">
              <CardActivityEntry
                v-for="change in [...item.entry.changes].reverse()"
                :key="change.id"
                :actor="change.actor"
                :agent="change.agent"
                :app="change.app"
                :icon="change.icon"
                :tone="change.tone"
                :keypath="`cards.activity.${change.key}`"
                :params="change.params"
                :people="change.people"
                :datetime="change.occurredAt"
                :time="formatDate(change.occurredAt, locale, timeZone)"
                class="relative ps-6"
              />
            </template>
            <li
              v-if="item.kind === 'comment'"
              class="relative flex gap-3.5 outline-none"
              tabindex="-1"
              :data-comment="item.comment.id"
              :data-comment-target="jumpedTo === item.comment.id || undefined"
            >
              <UAvatar
                :text="initials(item.comment.author.name)"
                alt=""
                aria-hidden="true"
                class="size-7 flex-none ring-[3px] ring-(--ui-bg)"
                :class="item.comment.deletedAt && 'bg-accented'"
                :style="item.comment.deletedAt ? undefined : { background: avatarColor(item.comment.author.name) }"
                :ui="{ fallback: item.comment.deletedAt ? 'text-[11px] font-semibold text-dimmed' : 'text-[11px] font-semibold text-on-solid' }"
              />
              <p
                v-if="item.comment.deletedAt"
                class="m-0 flex-1 rounded-xl border border-dashed border-default px-3.5 py-2.5 text-[13px] text-dimmed italic"
                data-comment-deleted
              >
                {{ $t('cards.comments.deleted', { name: item.comment.author.name, date: formatDate(item.comment.deletedAt, locale, timeZone) }) }}
              </p>
              <article
                v-else
                class="min-w-0 flex-1 overflow-hidden rounded-xl border border-default bg-elevated outline-2 outline-transparent transition-[outline-color] duration-500"
                :class="jumpedTo === item.comment.id && 'outline-primary'"
              >
                <div class="flex items-center gap-2 border-b border-default bg-accented px-3 py-2 text-[13px]">
                  <span class="font-semibold text-highlighted">{{ item.comment.author.name }}</span>
                  <AgentBadge v-if="item.comment.author.agent" />
                  <time
                    :datetime="item.comment.createdAt"
                    :title="formatTime(item.comment.createdAt, locale, timeZone)"
                    class="text-xs whitespace-nowrap text-dimmed"
                  >{{ formatDate(item.comment.createdAt, locale, timeZone) }}</time>
                  <span
                    v-if="item.comment.editedAt"
                    class="text-xs whitespace-nowrap text-dimmed"
                    :title="`${formatDate(item.comment.editedAt, locale, timeZone)}, ${formatTime(item.comment.editedAt, locale, timeZone)}`"
                    data-comment-edited
                  >· {{ $t('cards.comments.edited') }}</span>
                  <span class="flex-1" />
                  <template v-if="item.comment.author.id === userId && editingId !== item.comment.id">
                    <UButton
                      :aria-label="$t('cards.comments.edit', { name: item.comment.author.name })"
                      icon="i-tabler-pencil"
                      color="neutral"
                      variant="ghost"
                      size="xs"
                      class="size-6 justify-center p-0 text-dimmed"
                      :data-comment-edit="item.comment.id"
                      @click="startEditing(item.comment)"
                    />
                    <UButton
                      :aria-label="$t('cards.comments.delete', { name: item.comment.author.name })"
                      icon="i-tabler-trash"
                      color="neutral"
                      variant="ghost"
                      size="xs"
                      class="size-6 justify-center p-0 text-dimmed"
                      data-comment-delete
                      @click="deletingId = item.comment.id"
                    />
                  </template>
                </div>
                <template v-if="editingId === item.comment.id">
                  <!-- Capture: the editor binds Mod-Enter to a line break. -->
                  <CardDescriptionEditor
                    v-model="editDraft"
                    :label="$t('cards.comments.editLabel')"
                    :error-id="editError ? 'comment-edit-error' : undefined"
                    autofocus
                    compact
                    :project-id="props.projectId"
                    :card-key="props.cardKey"
                    data-comment-edit-input
                    @keydown.capture.esc.prevent.stop="stopEditing"
                    @keydown.capture.meta.enter.prevent.stop="saveEdit(item.comment)"
                    @keydown.capture.ctrl.enter.prevent.stop="saveEdit(item.comment)"
                  />
                  <div class="flex flex-wrap items-center justify-end gap-2 border-t border-default bg-accented py-2 ps-3.5 pe-2.5">
                    <p
                      v-if="editError"
                      id="comment-edit-error"
                      class="me-auto text-[13px] text-error"
                    >
                      {{ editError }}
                    </p>
                    <CardEditorHint v-else />
                    <UButton
                      color="neutral"
                      variant="ghost"
                      size="sm"
                      @click="stopEditing"
                    >
                      {{ $t('cards.comments.cancel') }}
                    </UButton>
                    <UButton
                      :loading="saving"
                      size="sm"
                      data-comment-save
                      @click="saveEdit(item.comment)"
                    >
                      {{ $t('cards.comments.save') }}
                    </UButton>
                  </div>
                </template>
                <!-- A wrapper: CardDescription's root is a fragment, so it drops attributes. -->
                <div
                  v-else
                  class="px-3.5 py-3 [&_[data-card-description]>:last-child]:mb-0"
                  data-comment-body
                >
                  <CardDescription
                    :markdown="item.comment.body ?? ''"
                    :project-id="props.projectId"
                  />
                </div>
                <CardCommentReactions
                  v-if="editingId !== item.comment.id"
                  :comment="item.comment"
                  :card-key="props.cardKey"
                  :user-id="userId"
                  @change="replace"
                />
              </article>
            </li>
          </template>
        </ol>
        <p
          v-else
          class="text-[13px] text-dimmed"
        >
          {{ $t(`cards.timeline.empty.${view}`) }}
        </p>
      </fieldset>
    </template>
    <UModal
      v-model:open="deleteOpen"
      :title="$t('cards.comments.deleteTitle')"
      :description="$t('cards.comments.deleteDescription')"
      :dismissible="!deleting"
    >
      <template #body>
        <div class="flex justify-end gap-2">
          <UButton
            color="neutral"
            variant="ghost"
            :disabled="deleting"
            @click="deleteOpen = false"
          >
            {{ $t('cards.comments.cancel') }}
          </UButton>
          <UButton
            color="error"
            :loading="deleting"
            data-comment-confirm-delete
            @click="confirmDelete"
          >
            {{ $t('cards.comments.deleteConfirm') }}
          </UButton>
        </div>
      </template>
    </UModal>
  </section>
</template>
