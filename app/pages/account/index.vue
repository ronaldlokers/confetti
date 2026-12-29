<script setup lang="ts">
import { authClient } from '~~/lib/auth-client'
import { displayNameSchema } from '#shared/contracts/profile'
import { THEME_FIELDS, type ThemeMode } from '#shared/constants/themes'

const { t } = useI18n()
useSeoMeta({ title: () => t('account.profile') })
const { data: session } = await authClient.useSession(useFetch)
const name = ref(session.value?.user.name ?? '')
const pending = ref(false)
const error = ref('')
const toast = useToast()
const mode = useColorMode()
const shortcuts = useCharacterShortcutsEnabled()

const { data: defaults } = await useDefaultThemes()
const themeModes = ['light', 'dark'] as const
const chosen = (slot: ThemeMode) => session.value?.user[THEME_FIELDS[slot]] ?? null

async function saveTheme(slot: ThemeMode, theme: string | null) {
  try {
    const result = await authClient.updateUser({ [THEME_FIELDS[slot]]: theme })
    if (result.error) throw result.error
  } catch {
    toast.add({ title: t('account.failed'), color: 'error' })
  }
}

// Picking a theme shows it, so the mode follows.
function pickTheme(slot: ThemeMode, theme: string) {
  mode.preference = slot
  return saveTheme(slot, theme)
}

async function save() {
  const valid = displayNameSchema.safeParse(name.value)
  if (!valid.success) {
    error.value = t('account.invalidName')
    return
  }
  error.value = ''
  pending.value = true
  try {
    const result = await authClient.updateUser({ name: valid.data })
    if (result.error) throw result.error
    name.value = valid.data
    toast.add({ title: t('account.saved'), color: 'success' })
  } catch {
    error.value = t('account.failed')
  } finally {
    pending.value = false
  }
}
</script>

<template>
  <div class="max-w-xl">
    <h1 class="mb-5 text-2xl font-semibold tracking-tight text-highlighted">
      {{ t('account.profile') }}
    </h1>
    <form
      class="space-y-5 rounded-xl border border-default bg-elevated p-5"
      @submit.prevent="save"
    >
      <UFormField
        :label="t('account.name')"
        :description="t('account.nameHint')"
        :error="error || undefined"
      >
        <UInput
          v-model="name"
          autocomplete="name"
          maxlength="100"
          required
          class="w-full"
          :ui="{ base: 'h-[38px]' }"
        />
      </UFormField>
      <UFormField :label="t('account.email')">
        <UInput
          :model-value="session?.user.email"
          type="email"
          readonly
          class="w-full"
          :ui="{ base: 'h-[38px] text-muted' }"
        />
      </UFormField>
      <UButton
        type="submit"
        :loading="pending"
        :disabled="name.trim() === session?.user.name"
      >
        {{ t('account.save') }}
      </UButton>
    </form>
    <SignInMethods />
    <section class="mt-6 space-y-4 rounded-xl border border-default bg-elevated p-5">
      <h2 class="font-semibold text-highlighted">
        {{ t('account.preferences') }}
      </h2>
      <div class="flex flex-wrap items-center justify-between gap-3">
        <span
          id="appearance"
          class="text-sm font-medium"
        >{{ t('account.appearance') }}</span>
        <div
          role="group"
          aria-labelledby="appearance"
          class="flex w-52 rounded-lg bg-tint p-0.5"
        >
          <button
            v-for="option in ['system', 'light', 'dark']"
            :key="option"
            type="button"
            class="flex-1 cursor-pointer rounded-md py-1 text-[13px] font-medium text-muted hover:text-highlighted aria-pressed:bg-default aria-pressed:text-highlighted aria-pressed:shadow-xs"
            :aria-pressed="!mode.unknown && mode.preference === option"
            @click="mode.preference = option"
          >
            {{ t('account.' + option) }}
          </button>
        </div>
      </div>
      <div
        v-for="slot in themeModes"
        :key="slot"
        class="space-y-2"
      >
        <div class="flex items-center justify-between gap-3">
          <h3
            :id="slot + '-theme'"
            class="text-sm font-medium"
          >
            {{ t(`account.${slot}Theme`) }}
          </h3>
          <UButton
            v-if="chosen(slot)"
            variant="link"
            class="p-0 text-[13px] underline"
            :aria-describedby="slot + '-theme'"
            @click="saveTheme(slot, null)"
          >
            {{ t('account.useDefault') }}
          </UButton>
          <span
            v-else
            class="text-[13px] text-muted"
          >{{ t('account.default') }}</span>
        </div>
        <ThemeGrid
          :mode="slot"
          :selected="chosen(slot) ?? defaults?.[THEME_FIELDS[slot]]"
          :labelledby="slot + '-theme'"
          @pick="pickTheme(slot, $event)"
        />
      </div>
      <USwitch
        v-model="shortcuts"
        :label="t('account.characterShortcuts')"
        :ui="{ wrapper: 'ms-0', base: 'tap-target' }"
        class="w-full flex-row-reverse justify-between gap-3"
      />
    </section>
  </div>
</template>
