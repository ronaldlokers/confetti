<script setup lang="ts" generic="T extends string">
import { DropdownMenu } from 'reka-ui/namespaced'

const open = defineModel<boolean>('open', { default: false })
const selection = defineModel<T | null>({ required: true })
const props = withDefaults(defineProps<{ field: string, empty: string, values: readonly (T | null)[], disabled?: boolean, compact?: boolean, labelFor?: (value: T | null) => string, clearable?: boolean }>(), { clearable: true })
const { t } = useI18n()
const nameOf = (value: T | null) => props.labelFor?.(value) ?? t(`cards.${props.field}.${value ?? props.empty}`)
const label = computed(() => nameOf(selection.value))
</script>

<template>
  <span
    class="inline-flex items-center gap-1.5"
    :class="compact && selection && ['rounded-full border border-primary bg-primary/10', clearable ? 'pe-1' : 'pe-2']"
  >
    <DropdownMenu.Root
      v-model:open="open"
      :modal="false"
    >
      <DropdownMenu.Trigger
        :disabled="disabled"
        :aria-label="compact && !selection ? $t(`cards.${field}.label`) : $t(compact ? `cards.${field}.change` : `cards.${field}.current`, { selection: label })"
        class="inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-primary"
        :class="compact
          ? ['h-9 ps-2 text-[13px] md:h-6 md:text-xs', !selection && 'rounded-full border border-dashed border-default pe-2 text-muted hover:border-primary md:h-[26px]']
          : 'h-11 rounded-lg border border-default bg-elevated px-2 text-[13px] text-highlighted md:h-[30px]'"
      >
        <slot :value="selection" />
        {{ compact && !selection ? $t(`cards.${field}.label`) : label }}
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
          :aria-label="$t(`cards.${field}.label`)"
          class="z-50 rounded-lg border border-default bg-elevated p-1 shadow-md"
          :class="compact ? 'w-[180px]' : 'w-[220px]'"
        >
          <DropdownMenu.RadioGroup :model-value="selection ?? empty">
            <DropdownMenu.RadioItem
              v-for="value in values"
              :key="value ?? empty"
              :value="value ?? empty"
              class="flex h-11 cursor-pointer items-center gap-1.5 rounded-md px-2 text-[13px] text-highlighted outline-none data-[highlighted]:bg-accented data-[state=checked]:bg-primary/10 md:h-8"
              @select="selection = value"
            >
              <slot :value="value" />
              {{ nameOf(value) }}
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
      v-if="compact && selection && clearable"
      type="button"
      :aria-label="$t(`cards.${field}.clear`)"
      :disabled="disabled"
      class="inline-flex size-5 cursor-pointer items-center justify-center rounded-full hover:bg-accented"
      @click="selection = null"
    >
      <UIcon
        name="i-tabler-x"
        class="size-3"
      />
    </button>
  </span>
</template>
