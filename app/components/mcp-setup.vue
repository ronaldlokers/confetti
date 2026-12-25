<script setup lang="ts">
// Shown next to a new token, the only time its secret is known. Rendered in the browser only, after a click.
const props = defineProps<{ secret: string }>()
const { t } = useI18n()
const id = useId()
const address = `${window.location.origin}/mcp`
const client = ref<McpClient>('claudeCode')
const blocks = computed(() => mcpSetup(address, props.secret)[client.value])

const copied = ref('')
const failed = ref(false)
watch(client, () => {
  copied.value = ''
  failed.value = false
})

async function copy(name: string, text: string) {
  failed.value = false
  try {
    await navigator.clipboard.writeText(text)
    copied.value = name
  } catch {
    copied.value = ''
    failed.value = true
    const source = document.getElementById(`${id}-${name}`)
    if (source instanceof HTMLInputElement) source.select()
    else if (source) window.getSelection()?.selectAllChildren(source)
  }
}
</script>

<template>
  <section
    :aria-labelledby="`${id}-title`"
    class="flex min-w-0 flex-col gap-2.5"
    data-mcp-setup
  >
    <div class="flex flex-col gap-0.5">
      <h3
        :id="`${id}-title`"
        class="text-[13px] font-semibold text-highlighted"
      >
        {{ t('mcpSetup.title') }}
      </h3>
      <p class="text-xs text-muted">
        {{ t('mcpSetup.intro') }}
      </p>
    </div>
    <div class="flex flex-col gap-1.5">
      <label
        :for="`${id}-address`"
        class="text-[13px] font-medium"
      >{{ t('account.apps.address') }}</label>
      <div class="flex gap-2">
        <input
          :id="`${id}-address`"
          :value="address"
          readonly
          class="h-[38px] min-w-0 flex-1 rounded-lg border border-default bg-default px-2.5 font-mono text-[13px]"
          @focus="($event.target as HTMLInputElement).select()"
        >
        <UButton
          color="neutral"
          variant="outline"
          :icon="copied === 'address' ? 'i-tabler-check' : 'i-tabler-copy'"
          data-mcp-copy="address"
          @click="copy('address', address)"
        >
          <span>{{ t(copied === 'address' ? 'account.copied' : 'account.copy') }}<span class="sr-only"> {{ t('account.apps.address') }}</span></span>
        </UButton>
      </div>
    </div>
    <div
      role="group"
      :aria-label="t('mcpSetup.client')"
      class="flex gap-1 rounded-[10px] bg-accented p-1"
    >
      <button
        v-for="option in MCP_CLIENTS"
        :key="option"
        type="button"
        class="h-[30px] flex-1 cursor-pointer rounded-lg text-[13px] font-medium text-muted hover:text-highlighted focus-visible:outline-2 focus-visible:outline-primary aria-pressed:bg-elevated aria-pressed:text-highlighted aria-pressed:ring aria-pressed:ring-(--ui-border)"
        :aria-pressed="client === option"
        @click="client = option"
      >
        {{ t(`mcpSetup.clients.${option}`) }}
      </button>
    </div>
    <div
      v-for="block in blocks"
      :key="client + block.id"
      class="overflow-hidden rounded-lg border border-default bg-muted"
    >
      <div class="flex items-center gap-2 border-b border-default py-1.5 ps-3 pe-1.5">
        <span
          :id="`${id}-${block.id}-where`"
          class="min-w-0 flex-1 text-xs text-dimmed wrap-anywhere"
        >{{ t(`mcpSetup.where.${client}.${block.id}`) }}</span>
        <UButton
          color="neutral"
          variant="outline"
          size="sm"
          :icon="copied === block.id ? 'i-tabler-check' : 'i-tabler-copy'"
          :data-mcp-copy="block.id"
          @click="copy(block.id, block.code)"
        >
          <span>{{ t(copied === block.id ? 'account.copied' : 'account.copy') }}<span class="sr-only"> {{ t(`mcpSetup.blocks.${block.id}`) }}</span></span>
        </UButton>
      </div>
      <!-- Long lines scroll, so the keyboard must be able to reach it. -->
      <pre
        :id="`${id}-${block.id}`"
        tabindex="0"
        role="group"
        :aria-labelledby="`${id}-${block.id}-where`"
        class="overflow-x-auto p-3 font-mono text-xs/[1.6] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
        :data-mcp-code="block.id"
      >{{ block.code }}</pre>
    </div>
    <p
      v-if="failed"
      role="alert"
      class="text-sm text-error"
    >
      {{ t('mcpSetup.copyFailed') }}
    </p>
    <p class="text-xs text-dimmed">
      {{ t('mcpSetup.rest') }}
      <ApiReferenceLink new-tab />
    </p>
  </section>
</template>
