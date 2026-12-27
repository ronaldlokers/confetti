<script setup lang="ts">
import type { DefaultThemes } from '#shared/contracts/admin'
import { THEME_FIELDS, type ThemeMode } from '#shared/constants/themes'

const { t } = useI18n()
useSeoMeta({ title: () => t('admin.appearance') })
const toast = useToast()
const { data: defaults } = await useDefaultThemes()
const modes = ['light', 'dark'] as const

async function pick(mode: ThemeMode, theme: string) {
  try {
    defaults.value = await $fetch<DefaultThemes>('/api/v1/admin/default-themes', { method: 'PATCH', body: { [THEME_FIELDS[mode]]: theme } })
  } catch {
    toast.add({ title: t('admin.failed'), color: 'error' })
  }
}
</script>

<template>
  <div class="flex flex-col gap-4 lg:gap-6">
    <div class="flex flex-col gap-1.5">
      <h1 class="text-2xl font-semibold tracking-tight text-highlighted">
        {{ t('admin.appearance') }}
      </h1>
      <p class="text-sm text-muted">
        {{ t('admin.appearanceIntro') }}
      </p>
    </div>
    <section
      v-for="mode in modes"
      :key="mode"
      class="space-y-3 rounded-xl border border-default bg-elevated p-4"
    >
      <h2
        :id="mode + '-default'"
        class="text-[13px] font-semibold"
      >
        {{ t(`admin.${mode}Default`) }}
      </h2>
      <ThemeGrid
        :mode="mode"
        :selected="defaults?.[THEME_FIELDS[mode]]"
        :labelledby="mode + '-default'"
        @pick="pick(mode, $event)"
      />
    </section>
  </div>
</template>
