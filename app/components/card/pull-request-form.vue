<script setup lang="ts">
const props = defineProps<{ endpoint: string, example: string, mobile: boolean }>()
const emit = defineEmits<{ linked: [], cancel: [] }>()
const { t } = useI18n()

const url = ref('')
const saving = ref(false)
const failure = ref('')
const id = useId()
const input = useTemplateRef('input')

onMounted(() => nextTick(() => input.value?.focus()))
watch(url, () => {
  failure.value = ''
})

async function submit() {
  if (saving.value || !url.value.trim()) return
  saving.value = true
  failure.value = ''
  try {
    await $fetch(props.endpoint, { method: 'POST', body: { url: url.value } })
    emit('linked')
  } catch (cause) {
    failure.value = (cause as { data?: { error?: { message?: string } } }).data?.error?.message || t('cards.pullRequests.failed')
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <form
    class="flex flex-col gap-2"
    @submit.prevent="submit"
    @keydown.esc.stop.prevent="emit('cancel')"
  >
    <div class="flex flex-col gap-2 md:flex-row md:items-center">
      <label
        :for="id"
        class="text-[13px] font-medium text-highlighted md:sr-only"
      >{{ t('cards.pullRequests.address') }}</label>
      <input
        :id="id"
        ref="input"
        v-model="url"
        type="text"
        inputmode="url"
        autocomplete="off"
        spellcheck="false"
        maxlength="2000"
        :placeholder="example"
        :aria-invalid="!!failure"
        :aria-describedby="failure ? `${id}-error` : undefined"
        class="h-11 min-w-0 rounded-[10px] border bg-default px-3 text-base text-highlighted outline-none placeholder:text-dimmed md:h-8 md:flex-1 md:rounded-md md:px-2.5 md:text-[13px]"
        :class="failure ? 'border-error ring-[3px] ring-error/15' : 'border-default focus:border-primary focus:ring-[3px] focus:ring-primary/15'"
      >
      <UButton
        type="submit"
        class="max-md:h-12 max-md:justify-center max-md:rounded-xl max-md:text-sm max-md:font-semibold"
        :loading="saving"
      >
        {{ t('cards.pullRequests.link') }}
        <UKbd
          v-if="!mobile"
          value="enter"
          variant="onPrimary"
          aria-hidden="true"
        />
      </UButton>
      <UButton
        color="neutral"
        variant="ghost"
        class="max-md:h-12 max-md:justify-center max-md:rounded-xl max-md:text-sm max-md:font-semibold"
        @click="emit('cancel')"
      >
        {{ t('cards.pullRequests.cancel') }}
        <UKbd
          v-if="!mobile"
          value="escape"
          aria-hidden="true"
        />
      </UButton>
    </div>
    <p
      v-if="failure"
      :id="`${id}-error`"
      role="alert"
      class="flex items-center gap-1.5 text-xs text-error"
    >
      <UIcon
        name="i-tabler-alert-circle"
        class="size-4 shrink-0"
      />
      {{ failure }}
    </p>
  </form>
</template>
