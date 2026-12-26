<script setup lang="ts">
const props = defineProps<{ label: string, value: string }>()
const id = useId()
const input = useTemplateRef('input')
const copied = ref(false)
const failed = ref(false)

async function copy() {
  try {
    await navigator.clipboard.writeText(props.value)
    copied.value = true
    failed.value = false
  } catch {
    copied.value = false
    failed.value = true
    input.value?.select()
  }
}
</script>

<template>
  <div class="flex flex-col gap-1.5">
    <label
      :for="id"
      class="text-[13px] font-medium"
    >{{ label }}</label>
    <div class="flex gap-2">
      <input
        :id="id"
        ref="input"
        :value="value"
        readonly
        class="h-[38px] min-w-0 flex-1 rounded-lg border border-default bg-default px-2.5 font-mono text-[13px]"
        @focus="input?.select()"
      >
      <UButton
        color="neutral"
        variant="outline"
        :icon="copied ? 'i-tabler-check' : 'i-tabler-copy'"
        @click="copy"
      >
        <span>{{ $t(copied ? 'account.copied' : 'account.copy') }}<span class="sr-only"> {{ label }}</span></span>
      </UButton>
    </div>
    <p
      v-if="failed"
      role="alert"
      class="text-sm text-error"
    >
      {{ $t('mcpSetup.copyFailed') }}
    </p>
  </div>
</template>
