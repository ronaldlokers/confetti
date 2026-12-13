<script setup lang="ts">
import { useProjectStore } from '~/stores/project'

const props = defineProps<{ projectId: string, sectionKey: string, primary?: boolean }>()
const store = useProjectStore()
const open = ref(false)
const pending = ref(false)
const failed = ref(false)
const name = computed(() => store.sectionName(props.sectionKey))
const choices = computed(() => store.sections.filter(item => item.key !== props.sectionKey))
const next = computed(() => choices.value.find(item => item.sprintState === 'planned')?.key)
const destination = ref('')
const unfinished = computed(() => store.boardCards.length - store.sprintDone)

function show() {
  destination.value = next.value ?? 'inbox'
  failed.value = false
  open.value = true
}

async function submit() {
  if (pending.value) return
  pending.value = true
  try {
    await store.completeSprint(props.projectId, props.sectionKey, unfinished.value ? destination.value : undefined)
    open.value = false
  } catch {
    failed.value = true
  } finally {
    pending.value = false
  }
}
</script>

<template>
  <UButton
    class="h-11 shrink-0 justify-center rounded-[9px] px-3 text-[13px] enabled:cursor-pointer md:h-[34px]"
    :class="primary ? 'max-md:flex-1' : 'ms-auto bg-elevated enabled:hover:bg-tint enabled:hover:ring-primary'"
    :color="primary ? 'primary' : 'neutral'"
    :variant="primary ? 'solid' : 'outline'"
    :disabled="!store.boardLoaded"
    :aria-label="$t('sprint.complete')"
    data-complete-sprint
    @click="show"
  >
    {{ $t('sprint.complete') }}
  </UButton>
  <UModal
    v-model:open="open"
    :title="$t('sprint.completeTitle', { name })"
    :description="$t('sprint.progress', { done: store.sprintDone, total: store.boardCards.length })"
    :ui="{ description: 'sr-only' }"
    :dismissible="!pending"
  >
    <template #body>
      <form
        class="space-y-4"
        @submit.prevent="submit"
      >
        <div class="grid grid-cols-2 gap-3 text-sm">
          <div class="rounded-lg border border-default p-3">
            <strong class="block text-primary">{{ $t('sprint.done', { count: store.sprintDone }) }}</strong>
            <span class="text-muted wrap-anywhere">{{ $t('sprint.stay', { name }) }}</span>
          </div>
          <div class="rounded-lg border border-default p-3">
            <strong class="block">{{ $t('sprint.unfinished', { count: unfinished }) }}</strong>
            <span
              v-if="unfinished"
              class="text-muted"
            >{{ $t('sprint.move') }}</span>
          </div>
        </div>
        <template v-if="unfinished">
          <label class="flex flex-col gap-1.5 text-sm font-medium">
            {{ $t('sprint.moveTo') }}
            <select
              v-model="destination"
              class="h-9 w-full rounded-lg border border-default bg-default px-2.5 text-sm"
              :disabled="pending"
              required
            >
              <option
                v-for="choice in choices"
                :key="choice.key"
                :value="choice.key"
              >
                {{ choice.key === next ? $t('sprint.next', { name: choice.name }) : choice.name }}
              </option>
            </select>
          </label>
          <p class="text-sm text-muted">
            {{ $t('sprint.order') }}
          </p>
        </template>
        <p
          v-if="failed"
          role="alert"
          class="text-sm text-error"
        >
          {{ $t('sprint.completeError') }}
        </p>
        <div class="flex justify-end gap-2">
          <UButton
            variant="ghost"
            color="neutral"
            :disabled="pending"
            @click="open = false"
          >
            {{ $t('cards.backlog.sections.cancel') }}
          </UButton>
          <UButton
            type="submit"
            class="enabled:cursor-pointer"
            :loading="pending"
          >
            {{ $t('sprint.complete') }}
          </UButton>
        </div>
      </form>
    </template>
  </UModal>
</template>
