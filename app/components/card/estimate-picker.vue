<script setup lang="ts">
import { estimateSchema } from '#shared/contracts/card'

const props = defineProps<{ modelValue: number | null, disabled?: boolean, detail?: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [value: number | null] }>()
const open = defineModel<boolean>('open', { default: false })
const draft = ref('')
const invalid = computed(() => !/^\d+$/.test(draft.value) || !estimateSchema.safeParse(Number(draft.value)).success)
watch(open, (value) => {
  if (value) draft.value = props.modelValue?.toString() ?? ''
})

function select(value: number | null) {
  open.value = false
  if (value !== props.modelValue) emit('update:modelValue', value)
}
</script>

<template>
  <UPopover v-model:open="open">
    <UButton
      color="neutral"
      variant="outline"
      size="sm"
      :disabled="disabled"
      :aria-label="modelValue ? $t('cards.estimate.change', { points: modelValue }) : undefined"
    >
      {{ modelValue ? $t('cards.estimate.points', { points: modelValue }) : $t(detail ? 'cards.estimate.add' : 'cards.estimate.label') }}
    </UButton>
    <template #content>
      <form
        class="w-60 space-y-3 p-3"
        @submit.stop.prevent="!invalid && select(Number(draft))"
      >
        <UFormField
          :label="$t('cards.estimate.label')"
          :error="draft && invalid ? $t('cards.estimate.invalid') : undefined"
        >
          <UInput
            v-model="draft"
            autofocus
            inputmode="numeric"
            class="w-full"
          >
            <template #trailing>
              {{ $t('cards.estimate.unit') }}
            </template>
          </UInput>
        </UFormField>
        <div class="flex justify-end gap-2">
          <UButton
            v-if="modelValue"
            color="neutral"
            variant="ghost"
            @click="select(null)"
          >
            {{ $t('cards.estimate.clear') }}
          </UButton>
          <UButton
            type="submit"
            :disabled="invalid || disabled"
          >
            {{ $t('cards.estimate.save') }}
          </UButton>
        </div>
      </form>
    </template>
  </UPopover>
</template>
