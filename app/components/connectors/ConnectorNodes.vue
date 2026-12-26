<script setup lang="ts">
import type { ConnectorNode, ConnectorTone } from '#shared/contracts/connectors'

// Draws what a connector returned. `inside` says what the nodes sit in: a row lets the text take the space that is left.
defineProps<{ nodes: ConnectorNode[], inside?: 'row' | 'box' }>()
const form = inject(CONNECTOR_FORM_KEY)!
const id = useId()

const TEXT: Record<ConnectorTone, string> = {
  neutral: 'text-muted', primary: 'text-primary', success: 'text-success', warning: 'text-warning', error: 'text-error'
}
const NOTICE: Record<ConnectorTone, { box: string, icon: string }> = {
  neutral: { box: 'border-default bg-elevated', icon: 'i-tabler-info-circle' },
  primary: { box: 'border-primary/40 bg-primary/10', icon: 'i-tabler-info-circle' },
  success: { box: 'border-success/40 bg-success/10', icon: 'i-tabler-circle-check' },
  warning: { box: 'border-warning/40 bg-warning/10', icon: 'i-tabler-alert-triangle' },
  error: { box: 'border-error/40 bg-error/10', icon: 'i-tabler-alert-triangle' }
}
const textOf = (node: { tone?: ConnectorTone }) => TEXT[node.tone ?? 'neutral']
const noticeOf = (node: { tone?: ConnectorTone }) => NOTICE[node.tone ?? 'neutral']
const GROW = 'min-w-0 flex-[1_1_220px]'
</script>

<template>
  <template
    v-for="(node, index) in nodes"
    :key="index"
  >
    <h2
      v-if="node.type === 'heading'"
      class="text-xs font-semibold tracking-wider text-muted uppercase"
      :class="inside === 'row' && GROW"
    >
      {{ node.text }}
    </h2>
    <ConnectorsCardMoves v-else-if="node.type === 'cardMoves'" />
    <p
      v-else-if="node.type === 'text'"
      class="wrap-anywhere"
      :class="[inside === 'row' && GROW, node.tone ? ['text-[13px]', TEXT[node.tone]] : ['text-sm', inside && 'font-semibold']]"
    >
      {{ node.text }}
    </p>
    <UIcon
      v-else-if="node.type === 'icon'"
      :name="node.name"
      class="size-5 shrink-0"
      :class="textOf(node)"
      aria-hidden="true"
    />
    <UBadge
      v-else-if="node.type === 'badge'"
      :label="node.text"
      :color="node.tone ?? 'neutral'"
      variant="subtle"
    />
    <UButton
      v-else-if="node.type === 'link'"
      :to="node.href"
      :target="node.href.startsWith('/') ? undefined : '_blank'"
      :trailing-icon="node.href.startsWith('/') ? undefined : 'i-tabler-external-link'"
      color="neutral"
      variant="outline"
      :class="inside !== 'row' && 'self-start'"
    >
      {{ node.text }}
      <span
        v-if="!node.href.startsWith('/')"
        class="sr-only"
      >{{ $t('apiReference.newTab') }}</span>
    </UButton>
    <div
      v-else-if="node.type === 'notice'"
      class="flex items-start gap-2.5 rounded-xl border px-3.5 py-3 text-[13px]"
      :class="noticeOf(node).box"
    >
      <UIcon
        :name="noticeOf(node).icon"
        class="mt-px size-4 shrink-0"
        :class="textOf(node)"
        aria-hidden="true"
      />
      <span class="min-w-0 wrap-anywhere">{{ node.text }}</span>
    </div>
    <div
      v-else-if="node.type === 'emptyState'"
      class="flex flex-col items-center gap-2 px-4 py-8 text-center"
    >
      <UIcon
        v-if="node.icon"
        :name="node.icon"
        class="size-7 text-dimmed"
        aria-hidden="true"
      />
      <h3 class="text-[15px] font-semibold">
        {{ node.title }}
      </h3>
      <p
        v-if="node.text"
        class="max-w-105 text-[13px] text-muted"
      >
        {{ node.text }}
      </p>
    </div>
    <ConnectorsConnectorCopyField
      v-else-if="node.type === 'copyField'"
      :label="node.label"
      :value="node.value"
      :class="inside === 'row' && GROW"
    />
    <div
      v-else-if="node.type === 'textField'"
      class="flex flex-col gap-1.5"
      :class="inside === 'row' && GROW"
    >
      <label
        :for="`${id}-${index}`"
        class="text-[13px] font-medium"
      >{{ node.label }}</label>
      <input
        :id="`${id}-${index}`"
        v-model="form.values[node.name]"
        :placeholder="node.placeholder"
        :disabled="form.disabled"
        :aria-describedby="node.hint ? `${id}-${index}-hint` : undefined"
        maxlength="2000"
        autocomplete="off"
        class="h-[38px] w-full max-w-90 rounded-lg border border-default bg-default px-2.5 text-sm text-highlighted disabled:opacity-60"
      >
      <span
        v-if="node.hint"
        :id="`${id}-${index}-hint`"
        class="text-xs text-dimmed"
      >{{ node.hint }}</span>
    </div>
    <div
      v-else-if="node.type === 'select'"
      class="flex flex-wrap gap-x-3 gap-y-1.5"
      :class="[inside ? 'items-center justify-between' : 'flex-col', inside === 'row' && GROW]"
    >
      <label
        :for="`${id}-${index}`"
        class="text-[13px] font-medium"
      >{{ node.label }}</label>
      <select
        :id="`${id}-${index}`"
        v-model="form.values[node.name]"
        :disabled="form.disabled || (!!node.action && !!form.running)"
        class="h-[38px] w-55 max-w-full rounded-lg border border-default bg-default px-2.5 text-sm text-highlighted disabled:opacity-60"
        @change="form.pick(node)"
      >
        <option
          v-for="option in node.options"
          :key="option.value"
          :value="option.value"
        >
          {{ option.label }}
        </option>
      </select>
    </div>
    <fieldset
      v-else-if="node.type === 'checkboxList'"
      :disabled="form.disabled"
      class="flex min-w-0 flex-col disabled:opacity-60"
      :class="inside === 'row' && GROW"
    >
      <legend class="mb-1.5 text-[13px] font-medium">
        {{ node.label }}
      </legend>
      <div class="divide-y divide-default rounded-xl border border-default bg-elevated">
        <label
          v-for="option in node.options"
          :key="option.value"
          class="flex min-h-11 items-center gap-2.5 px-3.5 py-2 text-sm"
        >
          <input
            v-model="form.values[node.name]"
            type="checkbox"
            :value="option.value"
            class="size-4 shrink-0 accent-primary"
          >
          <span class="min-w-0 wrap-anywhere">{{ option.label }}</span>
        </label>
      </div>
    </fieldset>
    <div
      v-else-if="node.type === 'stack'"
      :class="[node.boxed ? 'divide-y divide-default rounded-xl border border-default bg-elevated *:px-4 *:py-2.5' : ['flex flex-col', inside ? 'gap-0.5' : 'gap-4'], inside === 'row' && GROW]"
    >
      <ConnectorNodes
        :nodes="node.children"
        :inside="node.boxed || inside ? 'box' : undefined"
      />
    </div>
    <div
      v-else-if="node.type === 'row'"
      class="flex flex-wrap items-center gap-2.5"
      :class="inside && 'min-h-14'"
    >
      <ConnectorNodes
        :nodes="node.children"
        inside="row"
      />
    </div>
    <UButton
      v-else
      :icon="node.icon"
      :color="node.tone === 'primary' ? 'primary' : 'neutral'"
      :variant="node.tone === 'primary' ? 'solid' : node.tone === 'error' ? 'ghost' : 'outline'"
      :class="[node.tone === 'error' && 'text-error', !inside && 'self-start']"
      :disabled="form.disabled || node.disabled"
      :loading="form.running === node"
      :aria-label="node.label"
      @click="form.press(node)"
    >
      {{ node.text }}
    </UButton>
  </template>
</template>
