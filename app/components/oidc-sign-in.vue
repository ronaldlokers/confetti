<script setup lang="ts">
import { authClient } from '~~/lib/auth-client'

const { t } = useI18n()
const route = useRoute()
const { data } = await useFetch('/api/sign-in-options')
const provider = computed(() => data.value?.oidc)

const pending = ref(false)
const startError = ref('')

// Better Auth sends people back to /login?error=<code> when the provider's side fails.
const error = computed(() => {
  const code = route.query.error
  if (startError.value || !provider.value || typeof code !== 'string') return startError.value
  if (code === 'account_not_linked') return t('auth.oidc.accountExists', { provider: provider.value.name })
  if (code === 'registration_closed') return t('auth.oidc.registrationClosed', { provider: provider.value.name })
  if (code === 'access_denied') return t('auth.oidc.cancelled', { provider: provider.value.name })
  return t('auth.oidc.failed', { provider: provider.value.name })
})

async function signIn() {
  if (!provider.value) return
  pending.value = true
  startError.value = ''

  // On success the client follows the redirect to the provider, so the button stays busy.
  const result = await authClient.signIn.social({ provider: provider.value.id, callbackURL: safeRedirect(route.query.redirect), errorCallbackURL: '/login' })

  if (result.error) {
    startError.value = t('auth.oidc.unreachable', { provider: provider.value.name })
    pending.value = false
  }
}
</script>

<template>
  <template v-if="provider">
    <USeparator
      :label="$t('auth.oidc.or')"
      :ui="{ label: 'text-xs text-dimmed' }"
    />
    <UAlert
      v-if="error"
      color="error"
      variant="outline"
      icon="i-tabler-alert-circle"
      :description="error"
      :ui="{ root: 'ring-error p-3 gap-2.5', icon: 'size-4 mt-0.5', description: 'text-[13px]' }"
      role="alert"
    />
    <UButton
      color="neutral"
      variant="outline"
      icon="i-tabler-login-2"
      block
      class="h-11 rounded-[10px] bg-muted text-sm font-semibold ring-default"
      :loading="pending"
      @click="signIn"
    >
      {{ $t('auth.oidc.continue', { provider: provider.name }) }}
    </UButton>
  </template>
</template>
