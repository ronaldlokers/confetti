<script setup lang="ts">
import { PROJECT_MODES, type ProjectMode } from '#shared/constants/project'
import type { SectionListResponse } from '#shared/contracts/section'
import { useProjectStore } from '~/stores/project'

const props = defineProps<{ projectId: string }>()
const { t } = useI18n()
const toast = useToast()
const store = useProjectStore()
const { data: list, refresh } = await useFetch<SectionListResponse>(`/api/v1/projects/${props.projectId}/sections`)
const selected = ref(list.value?.boardSectionKey ?? '')
const mode = ref<ProjectMode>(list.value?.mode ?? 'kanban')
const active = computed(() => list.value?.items.find(item => item.sprintState === 'active'))
const pending = ref(false)

async function save() {
  pending.value = true
  try {
    // The mode first: going back to kanban puts the stored feed section on top, and the pick comes after.
    const modeChanged = mode.value !== (list.value?.mode ?? 'kanban')
    if (modeChanged) await store.changeMode(props.projectId, mode.value)
    if (mode.value === 'kanban' && selected.value !== list.value?.boardSectionKey) await store.changeBoardSection(props.projectId, selected.value)
    await refresh()
    mode.value = list.value?.mode ?? mode.value
    selected.value = list.value?.boardSectionKey ?? selected.value
    toast.add({ title: t(modeChanged ? 'projects.settings.modeSaved' : 'projects.settings.boardSaved'), color: 'success' })
  } catch {
    toast.add({ title: t('projects.settings.boardError'), description: t('projects.settings.boardErrorDescription'), color: 'error' })
  } finally {
    pending.value = false
  }
}
</script>

<template>
  <form
    class="flex flex-col gap-5 rounded-xl border border-default bg-muted p-5"
    data-settings-board
    @submit.prevent="save"
  >
    <fieldset
      class="flex flex-col gap-2"
      data-settings-mode
    >
      <legend class="mb-2 p-0 text-[13px] font-medium">
        {{ $t('projects.settings.mode') }}
      </legend>
      <label
        v-for="option in PROJECT_MODES"
        :key="option"
        class="flex cursor-pointer items-start has-disabled:cursor-not-allowed has-disabled:opacity-60 gap-2.5 rounded-[10px] border p-3 text-[13px]"
        :class="mode === option ? 'border-primary bg-primary/10' : 'border-default'"
        :data-settings-mode-option="option"
      >
        <input
          v-model="mode"
          type="radio"
          name="mode"
          :disabled="option === 'kanban' && !!active"
          :value="option"
          class="mt-0.75 shrink-0 accent-confetti-600"
        >
        <span>
          <b class="block font-semibold">{{ $t(`projects.settings.modes.${option}.title`) }}</b>
          <span class="text-muted">{{ option === 'kanban' && active ? $t('sprint.blocked', { name: active.name }) : $t(`projects.settings.modes.${option}.description`) }}</span>
        </span>
      </label>
    </fieldset>
    <div
      v-if="mode === 'kanban'"
      class="flex max-w-80 flex-col gap-1.5"
    >
      <label
        for="settings-board-section"
        class="text-[13px] font-medium"
      >{{ $t('projects.settings.boardSection') }}</label>
      <select
        id="settings-board-section"
        v-model="selected"
        aria-describedby="settings-board-section-hint"
        class="h-[38px] w-full rounded-lg border border-default bg-default px-2.5 text-sm font-normal text-highlighted"
        data-settings-board-section
      >
        <option
          v-for="item in list?.items"
          :key="item.key"
          :value="item.key"
        >
          {{ item.name }}
        </option>
      </select>
      <span
        id="settings-board-section-hint"
        class="text-xs font-normal text-dimmed"
      >{{ $t('projects.settings.boardSectionHint') }}</span>
    </div>
    <div class="flex flex-wrap justify-end gap-2">
      <UButton
        type="submit"
        :loading="pending"
        data-settings-board-save
      >
        {{ $t('projects.settings.save') }}
      </UButton>
    </div>
  </form>
</template>
