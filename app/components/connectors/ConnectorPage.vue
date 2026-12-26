<script setup lang="ts">
import type { ConnectorActionResponse, ConnectorButton, ConnectorNode, ConnectorPageResponse, ConnectorSummary, ConnectorValues } from '#shared/contracts/connectors'

// A settings or administration page that a connector describes in JSON. `baseUrl` is where its page and actions live.
const props = defineProps<{ connector: ConnectorSummary, baseUrl: string }>()
const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const archived = useArchivedProject()

// Not on the server: a connector may take seconds to answer, and the page around it does not wait.
const { data, error, status, refresh } = useFetch<ConnectorPageResponse>(() => props.baseUrl, { lazy: true, server: false })

const values = ref<ConnectorValues>({})
let received: ConnectorValues = {}
// What was typed stays, unless the connector now returns another value than before.
watch(data, (page) => {
  if (!page) return
  const next = connectorFieldValues(page.children)
  values.value = Object.fromEntries(Object.entries(next).map(([name, value]) =>
    [name, name in values.value && JSON.stringify(value) === JSON.stringify(received[name]) ? values.value[name]! : value]))
  received = next
}, { immediate: true })

const running = shallowRef<ConnectorNode>()
const failure = ref<string>()
const failureLine = useTemplateRef('failureLine')
const setupFailed = ref(route.query.connectorError === '1')

/** True when the action ran and the page is up to date again. */
async function run(node: ConnectorNode & { action?: string, params?: Record<string, string> }, sent: ConnectorValues = values.value) {
  if (running.value) return false
  running.value = node
  failure.value = undefined
  setupFailed.value = false
  let leaving = false
  try {
    const { redirect, error: refused } = await $fetch<ConnectorActionResponse>(`${props.baseUrl}/actions/${node.action}`, {
      method: 'POST', body: { params: node.params ?? {}, values: sent }
    })
    if (refused) {
      failure.value = refused
    } else if (redirect) {
      leaving = true
      leave(redirect)
    } else {
      await refresh()
      return true
    }
  } catch {
    failure.value = t('connectors.failed', { name: props.connector.name })
  } finally {
    // While the other site loads, the button keeps turning and a second click does nothing.
    if (!leaving) running.value = undefined
  }
  await nextTick()
  failureLine.value?.scrollIntoView({ block: 'nearest' })
  return false
}

function leave({ url, fields }: NonNullable<ConnectorActionResponse['redirect']>) {
  if (!fields) return window.location.assign(url)
  const form = Object.assign(document.createElement('form'), { method: 'post', action: url, hidden: true })
  form.append(...Object.entries(fields).map(([name, value]) => Object.assign(document.createElement('input'), { type: 'hidden', name, value })))
  document.body.append(form)
  form.submit()
}

// The browser can bring this page back as it was left.
const comeBack = () => (running.value = undefined)
onMounted(() => window.addEventListener('pageshow', comeBack))
onBeforeUnmount(() => window.removeEventListener('pageshow', comeBack))

// Kept while the dialog closes, so its text does not change on the way out.
const asked = shallowRef<{ button: ConnectorButton, values?: ConnectorValues }>()
const askOpen = ref(false)

function press(button: ConnectorButton, sent?: ConnectorValues) {
  if (running.value) return
  if (!button.confirm && !button.dialog) return runFromDialog(button, sent)
  failure.value = undefined
  asked.value = { button, values: sent }
  askOpen.value = true
}

async function runFromDialog(button: ConnectorButton, sent?: ConnectorValues) {
  if (await run(button, sent)) askOpen.value = false
}

// Only right after the other service: a reload does not open it again.
watch(data, (page) => {
  const { connectorReturned, ...query } = route.query
  if (!page || !connectorReturned) return
  if (page.openDialog) press(page.openDialog)
  router.replace({ query, hash: route.hash })
}, { immediate: true })

provide(CONNECTOR_FORM_KEY, reactive({
  values,
  disabled: computed(() => !data.value?.canEdit),
  running,
  press: (button: ConnectorButton) => press(button),
  async pick(select: Extract<ConnectorNode, { type: 'select' }>) {
    if (!select.action) return
    await run(select)
    // Show what is saved, also when the action failed or the connector kept its own value.
    values.value[select.name] = received[select.name]!
  }
}))
</script>

<template>
  <div
    class="flex min-w-0 flex-col gap-6"
    :aria-busy="status === 'pending'"
    data-connector-page
  >
    <div class="flex flex-col gap-1">
      <h1 class="text-[22px] font-semibold">
        {{ connector.name }}
      </h1>
      <p
        v-if="data?.description"
        class="text-[13px] text-muted"
      >
        {{ data.description }}
      </p>
      <p
        v-if="data && !data.canEdit && !archived?.archivedAt"
        class="flex items-center gap-1.5 text-xs text-dimmed"
      >
        <UIcon
          name="i-tabler-lock"
          class="size-3.5"
          aria-hidden="true"
        />
        {{ $t('connectors.ownerOnly') }}
      </p>
    </div>
    <p
      v-if="setupFailed"
      role="alert"
      class="flex items-start gap-2.5 rounded-xl border border-warning/40 bg-warning/10 px-3.5 py-3 text-[13px]"
    >
      <UIcon
        name="i-tabler-alert-triangle"
        class="mt-px size-4 shrink-0 text-warning"
        aria-hidden="true"
      />
      {{ $t('connectors.setupFailed', { name: connector.name }) }}
    </p>
    <div
      v-if="error"
      role="alert"
      class="flex flex-col items-center gap-3 rounded-xl border border-default bg-elevated px-4 py-10 text-center"
    >
      <UIcon
        name="i-tabler-plug-x"
        class="size-7 text-dimmed"
        aria-hidden="true"
      />
      <h2 class="text-[15px] font-semibold">
        {{ $t('connectors.error.title') }}
      </h2>
      <p class="max-w-105 text-[13px] text-muted">
        {{ $t('connectors.error.text', { name: connector.name }) }}
      </p>
      <UButton
        color="neutral"
        variant="outline"
        icon="i-tabler-refresh"
        @click="refresh()"
      >
        {{ $t('connectors.error.retry') }}
      </UButton>
    </div>
    <template v-else-if="data">
      <p
        v-if="failure && !askOpen"
        ref="failureLine"
        role="alert"
        class="text-sm text-error"
      >
        {{ failure }}
      </p>
      <ConnectorsConnectorNodes :nodes="data.children" />
    </template>
    <template v-else>
      <USkeleton class="h-14 w-full" />
      <USkeleton class="h-32 w-full" />
    </template>
    <ConnectorsConnectorDialog
      v-model:open="askOpen"
      :button="asked?.button"
      :running="running"
      :error="failure"
      @press="press"
      @run="(button, sent) => runFromDialog(button, sent ?? asked?.values)"
    />
  </div>
</template>
