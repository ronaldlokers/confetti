<script setup lang="ts">
import { authClient } from '~~/lib/auth-client'

const { t } = useI18n()
const route = useRoute()
const { data: options } = await useFetch('/api/sign-in-options')
const { data: accounts, error: loadError, refresh } = await useFetch<{ id: string, providerId: string }[]>('/api/auth/list-accounts')
const provider = computed(() => options.value?.oidc)
const linked = computed(() => provider.value && accounts.value?.find(account => account.providerId === provider.value!.id))
const hasPassword = computed(() => accounts.value?.some(account => account.providerId === 'credential'))
// Better Auth refuses to unlink the last account too; this only explains it.
const isLast = computed(() => accounts.value?.length === 1)

const pending = ref(false)
const actionError = ref('')

// Better Auth sends people back to /account?error=<code> when connecting fails.
const error = computed(() => {
  const code = route.query.error
  if (actionError.value || !provider.value || typeof code !== 'string') return actionError.value
  if (code === 'account_already_linked_to_different_user') return t('account.signIn.takenByOther', { provider: provider.value.name })
  if (code === 'access_denied') return t('account.signIn.cancelled', { provider: provider.value.name })
  return t('account.signIn.connectFailed', { provider: provider.value.name })
})

async function connect() {
  if (!provider.value) return
  pending.value = true
  actionError.value = ''
  // On success the client follows the redirect to the provider, so the button stays busy.
  const result = await authClient.linkSocial({ provider: provider.value.id, callbackURL: '/account', errorCallbackURL: '/account' })
  if (result.error) {
    actionError.value = t('account.signIn.connectFailed', { provider: provider.value.name })
    pending.value = false
  }
}

async function disconnect() {
  if (!provider.value || !linked.value) return
  pending.value = true
  actionError.value = ''
  const result = await authClient.unlinkAccount({ accountId: linked.value.id })
  if (result.error) actionError.value = t('account.signIn.disconnectFailed', { provider: provider.value.name })
  await refresh()
  pending.value = false
}
</script>

<template>
  <section class="mt-6 space-y-4 rounded-xl border border-default bg-elevated p-5">
    <h2 class="font-semibold text-highlighted">
      {{ t('account.signIn.title') }}
    </h2>
    <UAlert
      v-if="error || loadError"
      color="error"
      variant="outline"
      icon="i-tabler-alert-circle"
      :description="error || t('account.signIn.loadError')"
      :ui="{ root: 'ring-error p-3 gap-2.5', icon: 'size-4 mt-0.5', description: 'text-[13px]' }"
      role="alert"
    />
    <ul
      v-if="accounts"
      class="divide-y divide-default"
    >
      <li class="flex items-center justify-between gap-3 pb-3">
        <span class="flex items-center gap-2 text-sm font-medium">
          <UIcon
            name="i-tabler-key"
            class="size-4 text-muted"
          />
          {{ t('account.signIn.password') }}
        </span>
        <span class="text-[13px] text-muted">
          {{ hasPassword ? t('account.signIn.connected') : t('account.signIn.notConnected') }}
        </span>
      </li>
      <li
        v-if="provider"
        class="space-y-1 pt-3"
      >
        <div class="flex items-center justify-between gap-3">
          <span class="flex items-center gap-2 text-sm font-medium">
            <UIcon
              name="i-tabler-login-2"
              class="size-4 text-muted"
            />
            {{ provider.name }}
          </span>
          <span class="flex items-center gap-3">
            <span class="text-[13px] text-muted">
              {{ linked ? t('account.signIn.connected') : t('account.signIn.notConnected') }}
            </span>
            <UButton
              v-if="linked"
              color="neutral"
              variant="outline"
              size="sm"
              :loading="pending"
              :disabled="isLast"
              :aria-label="`${t('account.signIn.disconnect')} ${provider.name}`"
              @click="disconnect"
            >
              {{ t('account.signIn.disconnect') }}
            </UButton>
            <UButton
              v-else
              color="neutral"
              variant="outline"
              size="sm"
              :loading="pending"
              :aria-label="`${t('account.signIn.connect')} ${provider.name}`"
              @click="connect"
            >
              {{ t('account.signIn.connect') }}
            </UButton>
          </span>
        </div>
        <p
          v-if="linked && isLast"
          class="text-[13px] text-muted"
        >
          {{ t('account.signIn.lastMethod') }}
        </p>
      </li>
    </ul>
  </section>
</template>
