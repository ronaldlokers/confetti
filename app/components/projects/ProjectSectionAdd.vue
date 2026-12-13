<script setup lang="ts">
import { SECTION_TYPES, type SectionType } from '#shared/constants/project'
import { useProjectStore } from '~/stores/project'

const props = defineProps<{ projectId: string }>()
const { t } = useI18n()
const store = useProjectStore()
const open = ref(false)
const name = ref('')
// Only a project in sprint mode offers the choice; the mockup suggests a sprint there.
const sprintMode = computed(() => store.mode === 'sprints')
const type = ref<SectionType>('sprint')
const error = ref('')
const pending = ref(false)

watch(open, (isOpen) => {
  if (!isOpen) return
  name.value = ''
  type.value = 'sprint'
  error.value = ''
})

async function submit() {
  const problem = sectionNameProblem(name.value)
  if (problem) {
    error.value = t(problem === 'required' ? 'cards.backlog.sections.nameRequired' : 'cards.backlog.sections.nameTooLong')
    return
  }

  pending.value = true
  error.value = ''
  try {
    await store.addSection(props.projectId, name.value.trim(), sprintMode.value ? type.value : undefined)
    open.value = false
  } catch {
    error.value = t('cards.backlog.sections.error')
  } finally {
    pending.value = false
  }
}
</script>

<template>
  <UButton
    color="neutral"
    variant="outline"
    icon="i-tabler-plus"
    :class="{ 'h-11 shrink-0 cursor-pointer rounded-[9px] bg-elevated px-3 text-[13px] hover:bg-tint max-md:w-11 max-md:justify-center md:h-[34px]': sprintMode }"
    data-add-section
    @click="open = true"
  >
    <span :class="{ 'max-md:sr-only': sprintMode }">{{ $t('cards.backlog.sections.add') }}</span>
  </UButton>
  <UModal
    v-model:open="open"
    :title="$t('cards.backlog.sections.addTitle')"
    :description="$t('cards.backlog.sections.addDescription')"
    :dismissible="!pending"
  >
    <template #body>
      <form
        class="space-y-4"
        novalidate
        @submit.prevent="submit"
      >
        <UFormField
          :label="$t('cards.backlog.sections.name')"
          :error="error || undefined"
        >
          <UInput
            v-model="name"
            autofocus
            class="w-full"
            :disabled="pending"
            :aria-invalid="Boolean(error)"
            data-section-name-input
          />
        </UFormField>
        <fieldset
          v-if="sprintMode"
          class="flex flex-col gap-2"
          data-section-type
        >
          <legend class="mb-1.5 p-0 text-[13px] font-medium">
            {{ $t('cards.backlog.sections.type') }}
          </legend>
          <label
            v-for="option in SECTION_TYPES"
            :key="option"
            class="flex cursor-pointer items-start gap-2.5 rounded-[10px] border p-3 text-[13px]"
            :class="type === option ? 'border-primary bg-primary/10' : 'border-default'"
            :data-section-type-option="option"
          >
            <input
              v-model="type"
              type="radio"
              name="section-type"
              :value="option"
              :disabled="pending"
              class="mt-0.75 shrink-0 accent-confetti-600"
            >
            <span>
              <b class="block font-semibold">{{ $t(option === 'list' ? 'cards.backlog.sections.typeList' : 'cards.backlog.sections.typeSprint') }}</b>
              <span class="text-muted">{{ $t(option === 'list' ? 'cards.backlog.sections.typeListDescription' : 'cards.backlog.sections.typeSprintDescription') }}</span>
            </span>
          </label>
        </fieldset>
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
            :loading="pending"
          >
            {{ $t('cards.backlog.sections.submitAdd') }}
          </UButton>
        </div>
      </form>
    </template>
  </UModal>
</template>
