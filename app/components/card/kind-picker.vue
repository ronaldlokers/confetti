<script setup lang="ts">
import { DropdownMenu } from 'reka-ui/namespaced'
import { ISSUE_KINDS, type IssueKind } from '#shared/constants/card'

const open = defineModel<boolean>('open', { default: false })
const kind = defineModel<IssueKind>({ required: true })
defineProps<{ disabled?: boolean, compact?: boolean }>()
const { t } = useI18n()
const options = [null, ...ISSUE_KINDS]
const label = computed(() => t(`cards.kind.${kind.value ?? 'unspecified'}`))
</script>

<template>
  <span
    class="inline-flex items-center gap-1.5"
    :class="compact && kind && 'rounded-full border border-primary bg-primary/10 pe-1'"
  >
    <DropdownMenu.Root
      v-model:open="open"
      :modal="false"
    >
      <DropdownMenu.Trigger
        :disabled="disabled"
        :aria-label="compact && !kind ? $t('cards.kind.label') : $t(compact ? 'cards.kind.change' : 'cards.kind.current', { kind: label })"
        class="inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-primary"
        :class="compact
          ? ['h-9 ps-2 text-[13px] md:h-6 md:text-xs', !kind && 'rounded-full border border-dashed border-default pe-2 text-muted hover:border-primary md:h-[26px]']
          : 'h-11 rounded-lg border border-default bg-elevated px-2 text-[13px] text-highlighted md:h-[30px]'"
      >
        <CardKindIcon :kind="kind" />
        {{ compact && !kind ? $t('cards.kind.label') : label }}
        <UIcon
          v-if="!compact"
          name="i-tabler-chevron-down"
          class="size-3 text-dimmed"
        />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="start"
          :side-offset="6"
          :aria-label="$t('cards.kind.label')"
          class="z-50 rounded-lg border border-default bg-elevated p-1 shadow-md"
          :class="compact ? 'w-[180px]' : 'w-[220px]'"
        >
          <DropdownMenu.RadioGroup :model-value="kind ?? 'unspecified'">
            <DropdownMenu.RadioItem
              v-for="value in options"
              :key="value ?? 'unspecified'"
              :value="value ?? 'unspecified'"
              class="flex h-11 cursor-pointer items-center gap-1.5 rounded-md px-2 text-[13px] text-highlighted outline-none data-[highlighted]:bg-accented data-[state=checked]:bg-primary/10 md:h-8"
              @select="kind = value"
            >
              <CardKindIcon :kind="value" />
              {{ $t(`cards.kind.${value ?? 'unspecified'}`) }}
              <DropdownMenu.ItemIndicator class="ms-auto flex">
                <UIcon
                  name="i-tabler-check"
                  class="size-4 text-primary"
                />
              </DropdownMenu.ItemIndicator>
            </DropdownMenu.RadioItem>
          </DropdownMenu.RadioGroup>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
    <button
      v-if="compact && kind"
      type="button"
      :aria-label="$t('cards.kind.clear')"
      :disabled="disabled"
      class="inline-flex size-5 cursor-pointer items-center justify-center rounded-full hover:bg-accented"
      @click="kind = null"
    >
      <UIcon
        name="i-tabler-x"
        class="size-3"
      />
    </button>
  </span>
</template>
