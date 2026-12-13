<script setup lang="ts">
import type { SectionListResponse } from '#shared/contracts/section'
import { useProjectStore } from '~/stores/project'

const props = defineProps<{ projectId: string }>()
const { t } = useI18n()
const toast = useToast()
const store = useProjectStore()
const { data: list, refresh } = await useFetch<SectionListResponse>(`/api/v1/projects/${props.projectId}/sections`)
const selected = ref(list.value?.boardSectionKey ?? '')
const pending = ref(false)

async function save() {
  pending.value = true
  try {
    await store.changeBoardSection(props.projectId, selected.value)
    await refresh()
    selected.value = list.value?.boardSectionKey ?? selected.value
    toast.add({ title: t('projects.settings.boardSaved'), color: 'success' })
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
    <div class="flex max-w-80 flex-col gap-1.5">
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
