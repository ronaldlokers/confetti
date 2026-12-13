<script setup lang="ts">
import { useProjectStore } from '~/stores/project'

const props = defineProps<{ projectId: string, sectionKey: string, name: string, count: number }>()
const store = useProjectStore()
const zone = useTimeZone()
const { locale } = useI18n()
const open = ref(false)
const pending = ref(false)
const failed = ref(false)
const sprintName = ref('')
const today = ref('')
const endDate = ref('')

function show() {
  sprintName.value = props.name
  today.value = dayKey(new Date().toISOString(), zone.value)
  const suggested = new Date(today.value)
  suggested.setUTCDate(suggested.getUTCDate() + 14)
  endDate.value = suggested.toISOString().slice(0, 10)
  failed.value = false
  open.value = true
}

async function submit() {
  pending.value = true
  try {
    await store.startSprint(props.projectId, props.sectionKey, { name: sprintName.value, endDate: endDate.value, tz: zone.value })
    open.value = false
  } catch {
    failed.value = true
  } finally {
    pending.value = false
  }
}
</script>

<template>
  <div class="flex items-center gap-2.5 max-md:order-last max-md:w-full max-md:flex-row-reverse max-md:justify-end max-md:pb-3">
    <span
      v-if="store.activeSprint"
      :id="`blocked-${sectionKey}`"
      class="max-w-36 text-xs wrap-anywhere text-dimmed md:max-w-64"
    >
      {{ $t('sprint.blocked', { name: store.activeSprint.name }) }}
    </span>
    <UButton
      icon="i-tabler-player-play"
      class="h-11 shrink-0 justify-center rounded-[9px] border border-default bg-transparent px-3 text-[13px] ring-0 enabled:cursor-pointer enabled:hover:border-primary enabled:hover:bg-tint disabled:border-dashed disabled:bg-transparent disabled:text-dimmed disabled:opacity-100 max-md:flex-1 md:h-[34px]"
      color="neutral"
      variant="outline"
      :disabled="!!store.activeSprint"
      :aria-describedby="store.activeSprint ? `blocked-${sectionKey}` : undefined"
      :aria-label="$t('sprint.title', { name })"
      :data-start-sprint="sectionKey"
      @click="show"
    >
      {{ $t('sprint.start') }}
    </UButton>
  </div>
  <UModal
    v-model:open="open"
    :title="$t('sprint.title', { name })"
    :description="$t('sprint.cards', count)"
    :dismissible="!pending"
  >
    <template #body>
      <form
        class="space-y-4"
        @submit.prevent="submit"
      >
        <UFormField :label="$t('cards.backlog.sections.name')">
          <UInput
            v-model="sprintName"
            class="w-full"
            required
            maxlength="50"
            :disabled="pending"
          />
        </UFormField>
        <div class="grid grid-cols-2 gap-3">
          <UFormField :label="$t('sprint.starts')">
            <UInput
              class="w-full"
              :model-value="$t('sprint.today', { date: formatDate(today, locale) })"
              readonly
            />
          </UFormField>
          <UFormField :label="$t('sprint.ends')">
            <UInput
              v-model="endDate"
              type="date"
              class="w-full"
              autofocus
              required
              :min="today"
              :disabled="pending"
            />
          </UFormField>
        </div>
        <p class="text-sm text-muted">
          {{ $t('sprint.hint') }}
        </p>
        <p
          v-if="failed"
          role="alert"
          class="text-sm text-error"
        >
          {{ $t('sprint.error') }}
        </p>
        <div class="flex justify-end gap-2">
          <UButton
            color="neutral"
            variant="ghost"
            :disabled="pending"
            @click="open = false"
          >
            {{ $t('cards.backlog.sections.cancel') }}
          </UButton>
          <UButton
            type="submit"
            icon="i-tabler-player-play"
            :loading="pending"
          >
            {{ $t('sprint.start') }}
          </UButton>
        </div>
      </form>
    </template>
  </UModal>
</template>
