<script setup lang="ts">
import type { ConnectorButton, ConnectorNode, ConnectorValues } from '#shared/contracts/connectors'

// Asks before an action, or collects values for it in fields of its own.
const props = defineProps<{ button?: ConnectorButton, running?: ConnectorNode, error?: string }>()
const emit = defineEmits<{ press: [button: ConnectorButton, values?: ConnectorValues], run: [button: ConnectorButton, values?: ConnectorValues] }>()
const open = defineModel<boolean>('open', { required: true })
const id = useId()

const values = ref<ConnectorValues>({})
watch(() => props.button, button => (values.value = connectorFieldValues(button?.dialog?.children ?? [])))
const texts = computed(() => props.button?.dialog ?? props.button?.confirm)

provide(CONNECTOR_FORM_KEY, reactive({
  values,
  disabled: false,
  running: computed(() => props.running),
  press: (button: ConnectorButton) => emit('press', button, values.value),
  // A choice in a dialog waits for the button of that dialog.
  pick: () => {}
}))

const submitButton = useTemplateRef('submitButton')
// A dialog with fields starts in the first one, a question on its answer.
function focus(event: Event) {
  if (props.button?.dialog) return
  event.preventDefault()
  submitButton.value?.$el.focus()
}

function submit() {
  if (props.button) emit('run', props.button, props.button.dialog ? values.value : undefined)
}
</script>

<template>
  <UModal
    v-model:open="open"
    :title="texts?.title"
    :description="texts?.text"
    :dismissible="!running"
    :close="false"
    :content="{ onOpenAutoFocus: focus }"
  >
    <template
      v-if="button?.dialog"
      #body
    >
      <form
        :id="id"
        class="flex flex-col gap-4"
        @submit.prevent="submit"
      >
        <ConnectorsConnectorNodes :nodes="button.dialog.children" />
      </form>
    </template>
    <template #footer>
      <p
        v-if="error"
        role="alert"
        class="text-sm text-error"
      >
        {{ error }}
      </p>
      <UButton
        class="ms-auto"
        variant="ghost"
        color="neutral"
        :disabled="!!running"
        @click="open = false"
      >
        {{ $t('connectors.cancel') }}
        <UKbd
          value="escape"
          aria-hidden="true"
        />
      </UButton>
      <UButton
        ref="submitButton"
        :type="button?.dialog ? 'submit' : 'button'"
        :form="button?.dialog ? id : undefined"
        :color="button?.tone === 'error' ? 'error' : 'primary'"
        :loading="!!running"
        @click="button?.dialog || submit()"
      >
        {{ texts?.button }}
        <UKbd
          value="enter"
          variant="onPrimary"
          aria-hidden="true"
        />
      </UButton>
    </template>
  </UModal>
</template>
