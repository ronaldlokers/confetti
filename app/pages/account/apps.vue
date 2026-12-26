<script setup lang="ts">
const { t, locale } = useI18n()
useSeoMeta({ title: () => t('account.apps.title') })
const zone = useTimeZone()
const now = useNow()
// Only in the browser: how long ago an app was used differs between the server's clock and this one.
const { data, error, refresh } = await useFetch('/api/oauth/apps', { key: 'account-apps', server: false })

function lastUsed(value: string | null) {
  if (!value) return t('account.apps.neverUsed')
  const { unit, count } = elapsed(value, now.value)
  return t('account.apps.used', { ago: t(`notifications.ago.${unit}`, { count }, count) })
}

const copied = ref(false)
const copyFailed = ref(false)
const address = useTemplateRef('address')
async function copy() {
  copyFailed.value = false
  try {
    await navigator.clipboard.writeText(data.value!.address!)
    copied.value = true
  } catch {
    address.value?.select()
    copyFailed.value = true
  }
}

const revoking = ref<{ id: string, name: string }>()
const pending = ref(false)
const failed = ref(false)
const confirmButton = useTemplateRef('confirmButton')

function focusConfirm(event: Event) {
  event.preventDefault()
  confirmButton.value?.$el.focus()
}

async function revoke() {
  if (!revoking.value || pending.value) return
  pending.value = true
  failed.value = false
  try {
    await $fetch(`/api/oauth/apps/${revoking.value.id}`, { method: 'DELETE' })
    revoking.value = undefined
  } catch {
    failed.value = true
  } finally {
    pending.value = false
  }
  // Also after a failure: the app may have been revoked in another tab.
  await refresh()
}
</script>

<template>
  <div class="flex flex-col gap-4 lg:gap-6">
    <div class="flex flex-col gap-1.5 lg:gap-3">
      <h1 class="text-2xl font-semibold tracking-tight text-highlighted">
        {{ t('account.apps.title') }}
      </h1>
      <p class="max-w-xl text-sm text-muted">
        {{ t('account.apps.intro') }}
      </p>
    </div>

    <div
      v-if="error"
      role="alert"
    >
      {{ t('account.apps.loadError') }}
      <UButton
        variant="outline"
        @click="refresh()"
      >
        {{ t('account.retry') }}
      </UButton>
    </div>
    <template v-else-if="data?.apps.length">
      <ul
        :aria-label="t('account.apps.title')"
        class="divide-y divide-default rounded-xl border border-default bg-elevated"
      >
        <li
          v-for="app in data.apps"
          :key="app.id"
          class="grid grid-cols-[auto_minmax(0,1fr)_auto] gap-x-3 gap-y-3.5 p-4 lg:gap-y-2"
        >
          <span
            class="grid size-11 place-items-center rounded-[10px] bg-primary/15 text-sm font-bold text-primary lg:row-span-2"
            aria-hidden="true"
          >{{ Array.from(app.name).slice(0, 2).join('') }}</span>
          <div class="flex min-w-0 flex-col gap-0.5">
            <span class="text-sm font-semibold wrap-anywhere text-highlighted">{{ app.name }}</span>
            <span class="text-xs wrap-anywhere text-muted">
              <span class="max-lg:block">{{ app.host }}</span>
              <span
                aria-hidden="true"
                class="max-lg:hidden"
              > · </span>
              <span class="max-lg:inline-block max-lg:first-letter:uppercase">{{ t('account.apps.connected', { date: formatDate(app.createdAt, locale, zone) }) }} · {{ lastUsed(app.lastUsedAt) }}</span>
            </span>
          </div>
          <UButton
            color="neutral"
            variant="outline"
            class="self-start text-error max-lg:h-11 max-lg:rounded-[10px] max-lg:px-3.5"
            :aria-label="t('account.apps.revoke', { name: app.name })"
            @click="failed = false; revoking = app"
          >
            {{ t('account.revoke') }}
          </UButton>
          <ul
            v-if="app.projects.length || app.canCreateProjects"
            :aria-label="t('account.apps.access', { name: app.name })"
            class="flex gap-x-4 gap-y-2.5 max-lg:col-span-full max-lg:flex-col lg:col-span-2 lg:col-start-2 lg:flex-wrap"
          >
            <li
              v-for="scope in app.projects"
              :key="scope.projectId"
              class="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[13px]"
            >
              <span class="rounded bg-tint px-1.5 py-0.5 text-[10px] font-bold text-primary">{{ scope.prefix }}</span>
              <span
                v-if="scope.name"
                class="min-w-0 wrap-anywhere max-lg:flex-1"
              >{{ scope.name }}</span>
              <template
                v-for="capability in (['read', 'write'] as const)"
                :key="capability"
              >
                <span
                  v-if="scope.access[capability]"
                  class="rounded bg-tint px-2 py-0.5 text-xs text-muted lowercase"
                >{{ t(`account.${capability}`) }}</span>
              </template>
              <span
                v-if="scope.access.read !== scope.read || scope.access.write !== scope.write"
                class="text-xs text-warning"
                :class="{ 'max-lg:basis-full': scope.role }"
              >{{ scope.role ? t('account.reducedByRole', { role: t(`account.role.${scope.role}`) }) : t('account.noAccess') }}</span>
            </li>
            <li
              v-if="app.canCreateProjects"
              class="flex items-center text-[13px]"
            >
              <span class="rounded bg-tint px-2 py-0.5 text-xs text-muted lowercase">{{ t('account.createsProjects') }}</span>
            </li>
          </ul>
        </li>
      </ul>
      <p class="text-[13px] text-muted">
        {{ t('account.apps.hint') }}
      </p>
    </template>
    <div
      v-else-if="data"
      class="flex flex-col items-center gap-3 rounded-xl border border-dashed border-accented px-4 py-8 text-center lg:py-12"
    >
      <h2 class="text-base font-semibold text-highlighted">
        {{ t(`account.apps.${data.address ? 'empty' : 'off'}.title`) }}
      </h2>
      <p class="max-w-105 text-sm text-muted">
        {{ t(`account.apps.${data.address ? 'empty' : 'off'}.text`) }}
      </p>
      <div
        v-if="data.address"
        class="flex w-full max-w-105 gap-2 max-lg:flex-col"
      >
        <input
          ref="address"
          readonly
          :value="data.address"
          :aria-label="t('account.apps.address')"
          class="h-[38px] min-w-0 flex-1 rounded-[10px] border border-default bg-default px-3 font-mono text-[13px] max-lg:flex-none"
        >
        <UButton
          color="neutral"
          variant="outline"
          class="justify-center max-lg:h-11 max-lg:rounded-[10px]"
          :icon="copied ? 'i-tabler-check' : 'i-tabler-copy'"
          @click="copy"
        >
          {{ t(copied ? 'account.copied' : 'account.copy') }}
        </UButton>
      </div>
      <UButton
        v-else
        to="/account/tokens"
        color="neutral"
        variant="outline"
        class="justify-center max-lg:h-11 max-lg:w-full max-lg:rounded-[10px]"
      >
        {{ t('account.apps.off.tokens') }}
      </UButton>
      <p
        v-if="copyFailed"
        role="alert"
        class="text-sm text-error"
      >
        {{ t('account.apps.copyFailed') }}
      </p>
    </div>

    <UModal
      :open="!!revoking"
      :title="t('account.apps.confirm', { name: revoking?.name })"
      :description="t('account.apps.warning')"
      :dismissible="!pending"
      :close="false"
      :content="{ onOpenAutoFocus: focusConfirm }"
      @update:open="revoking = undefined"
    >
      <template #footer>
        <p
          v-if="failed"
          role="alert"
          class="text-sm text-error"
        >
          {{ t('account.apps.failed') }}
        </p>
        <UButton
          class="ms-auto"
          variant="ghost"
          color="neutral"
          :disabled="pending"
          @click="revoking = undefined"
        >
          {{ t('account.cancel') }}
          <UKbd
            value="escape"
            aria-hidden="true"
          />
        </UButton>
        <UButton
          ref="confirmButton"
          color="error"
          :loading="pending"
          @click="revoke"
        >
          {{ t('account.revoke') }}
          <UKbd
            value="enter"
            variant="onPrimary"
            aria-hidden="true"
          />
        </UButton>
      </template>
    </UModal>
  </div>
</template>
