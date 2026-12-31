<script setup lang="ts">
import { CARD_TYPE_ICON_NAMES, CARD_TYPE_NAME_MAX_LENGTH, type CardTypeIconName } from '#shared/constants/card'
import type { LabelColor } from '#shared/constants/project'

export interface CardTypeForm {
  name: string
  pluralName: string
  icon: CardTypeIconName
  color: LabelColor
  description: string
}

/** The fields a card type has, shared by the New type dialog and the edit view. */
defineProps<{ errors: { name?: string, pluralName?: string } }>()
const form = defineModel<CardTypeForm>({ required: true })
const id = useId()

// The mockup's sixteen show at once; a chosen one from the rest joins them so the choice stays in sight.
const COMMON: CardTypeIconName[] = ['circle-dot', 'bookmark', 'bug', 'bolt', 'square-rounded-check', 'tool', 'flask', 'rocket', 'bulb', 'file-text', 'flag', 'star', 'heart', 'users', 'target', 'shield']
const shown = computed(() => COMMON.includes(form.value.icon) ? COMMON : [...COMMON, form.value.icon])
const rest = computed(() => CARD_TYPE_ICON_NAMES.filter(icon => !shown.value.includes(icon)))
const moreOpen = ref(false)
function pick(icon: CardTypeIconName) {
  form.value.icon = icon
  moreOpen.value = false
}
const label = (icon: string) => icon.replaceAll('-', ' ')
const tile = 'grid size-[34px] cursor-pointer place-items-center rounded-lg border border-default bg-default text-muted hover:text-highlighted has-checked:border-primary has-checked:bg-accented has-focus-visible:outline-2 has-focus-visible:outline-primary'
</script>

<template>
  <div class="flex flex-col gap-4">
    <div class="flex flex-wrap gap-3">
      <div
        v-for="field in (['name', 'pluralName'] as const)"
        :key="field"
        class="flex min-w-40 flex-1 flex-col gap-1.5"
      >
        <label
          :for="`${id}-${field}`"
          class="text-[13px] font-medium"
        >{{ $t(`projects.cardTypes.${field}`) }}</label>
        <input
          :id="`${id}-${field}`"
          v-model="form[field]"
          :maxlength="CARD_TYPE_NAME_MAX_LENGTH"
          autocomplete="off"
          :aria-invalid="!!errors[field]"
          :aria-describedby="`${id}-${field}-error`"
          class="h-[38px] w-full rounded-lg border border-default bg-default px-2.5 text-sm text-highlighted aria-invalid:border-error"
          :data-card-type-field="field"
        >
        <span
          :id="`${id}-${field}-error`"
          role="alert"
          class="text-xs text-error empty:hidden"
          :data-card-type-error="field"
        >{{ errors[field] }}</span>
      </div>
    </div>
    <slot />
    <fieldset>
      <legend class="mb-1.5 text-[13px] font-medium">
        {{ $t('projects.cardTypes.icon') }}
      </legend>
      <div class="flex flex-wrap gap-1.5">
        <label
          v-for="icon in shown"
          :key="icon"
          :class="tile"
          :title="label(icon)"
          :data-card-type-icon-option="icon"
        >
          <input
            v-model="form.icon"
            type="radio"
            :name="`${id}-icon`"
            :value="icon"
            class="sr-only"
          >
          <UIcon
            :name="`i-tabler-${icon}`"
            class="size-4"
            :style="form.icon === icon ? { color: `var(--swatch-${form.color})` } : undefined"
          />
          <span class="sr-only">{{ label(icon) }}</span>
        </label>
        <UPopover
          v-if="rest.length"
          v-model:open="moreOpen"
        >
          <UButton
            icon="i-tabler-search"
            color="neutral"
            variant="outline"
            class="h-[34px]"
            data-card-type-more-icons
          >
            {{ $t('projects.cardTypes.moreIcons') }}
          </UButton>
          <template #content>
            <div class="flex max-w-64 flex-wrap gap-1.5 p-3">
              <button
                v-for="icon in rest"
                :key="icon"
                type="button"
                class="grid size-[34px] cursor-pointer place-items-center rounded-lg border border-default text-muted hover:text-highlighted focus-visible:outline-2 focus-visible:outline-primary"
                :aria-label="label(icon)"
                :title="label(icon)"
                :data-card-type-icon-option="icon"
                @click="pick(icon)"
              >
                <UIcon
                  :name="`i-tabler-${icon}`"
                  class="size-4"
                />
              </button>
            </div>
          </template>
        </UPopover>
      </div>
    </fieldset>
    <fieldset>
      <legend class="mb-2 text-[13px] font-medium">
        {{ $t('projects.cardTypes.color') }}
      </legend>
      <ProjectsLabelSwatches
        v-model="form.color"
        :name="`${id}-color`"
      />
    </fieldset>
    <div class="flex flex-col gap-1.5">
      <label
        :for="`${id}-description`"
        class="text-[13px] font-medium"
      >{{ $t('projects.cardTypes.description') }}</label>
      <input
        :id="`${id}-description`"
        v-model="form.description"
        maxlength="500"
        autocomplete="off"
        class="h-[38px] rounded-lg border border-default bg-default px-2.5 text-sm text-highlighted"
        data-card-type-field="description"
      >
    </div>
  </div>
</template>
