<script lang="ts" setup>
import type { FormSubmitEvent } from '@nuxt/ui'
import { z } from 'zod'
import { authClient } from '~~/lib/auth-client'

const { t } = useI18n()
useSeoMeta({ title: () => t('auth.login.title') })
const route = useRoute()

const schema = z.object({
  email: z.email(t('auth.login.emailInvalid')),
  password: z
    .string()
    .min(8, t('auth.login.passwordTooShort'))
    .max(128, t('auth.login.passwordTooLong'))
})

type Schema = z.output<typeof schema>

const state = reactive<Schema>({
  email: '',
  password: ''
})

const pending = ref(false)
const error = ref('')

async function login(event: FormSubmitEvent<Schema>) {
  pending.value = true
  error.value = ''

  try {
    const signIn = await authClient.signIn.email({
      email: event.data.email,
      password: event.data.password
    })

    if (signIn.error) {
      error.value = t('auth.login.error')
      return
    }

    const session = await authClient.getSession()

    if (!session.data) {
      error.value = t('auth.login.error')
      return
    }

    // A full load: the cached session refreshes a moment after sign-in, and the route guard would still see none.
    await navigateTo(safeRedirect(route.query.redirect), { external: true })
  } finally {
    pending.value = false
  }
}

const inputUi = { base: 'h-11 rounded-[10px] bg-default px-3 text-sm' }

definePageMeta({ layout: 'auth' })
</script>

<template>
  <AuthCard mode="login">
    <UForm
      :schema="schema"
      :state="state"
      class="flex flex-col gap-4"
      @submit="login"
    >
      <UFormField
        :label="$t('auth.login.email')"
        name="email"
      >
        <UInput
          v-model="state.email"
          type="email"
          autocomplete="email"
          class="w-full"
          :ui="inputUi"
        />
      </UFormField>

      <UFormField
        :label="$t('auth.login.password')"
        name="password"
      >
        <UInput
          v-model="state.password"
          type="password"
          autocomplete="current-password"
          class="w-full"
          :ui="inputUi"
        />
      </UFormField>

      <UAlert
        v-if="error"
        color="error"
        :description="error"
        role="alert"
      />

      <UButton
        type="submit"
        block
        class="mt-1 h-11 rounded-[10px] text-sm font-semibold"
        :loading="pending"
      >
        {{ $t('auth.login.submit') }}
      </UButton>
    </UForm>
  </AuthCard>
</template>
