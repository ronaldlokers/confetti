<script setup lang="ts">
import { authClient } from '~~/lib/auth-client'
import { displayNameSchema } from '#shared/contracts/profile'

const { t } = useI18n()
useSeoMeta({ title: () => t('account.profile') })
const { data: session } = await authClient.useSession(useFetch)
const name = ref(session.value?.user.name ?? '')
const pending = ref(false)
const error = ref('')
const toast = useToast()
const mode = useColorMode()
const shortcuts = useCharacterShortcutsEnabled()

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
          class="flex w-36 rounded-lg bg-tint p-0.5"
        >
          <button
            v-for="theme in ['light', 'dark']"
            :key="theme"
            type="button"
            class="flex-1 cursor-pointer rounded-md py-1 text-[13px] font-medium text-muted hover:text-highlighted aria-pressed:bg-default aria-pressed:text-highlighted aria-pressed:shadow-xs"
            :aria-pressed="!mode.unknown && mode.value === theme"
            @click="mode.preference = theme"
          >
            {{ t('account.' + theme) }}
          </button>
        </div>
      </div>
      <USwitch
        v-model="shortcuts"
        :label="t('account.characterShortcuts')"
        :ui="{ wrapper: 'ms-0' }"
        class="w-full flex-row-reverse justify-between gap-3"
      />
    </section>
  </div>
</template>
