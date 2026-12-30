<script setup lang="ts">
import { deviceName, type PushDevice } from '#shared/contracts/push'

const { t, locale } = useI18n()
useSeoMeta({ title: () => t('account.push.title') })
const zone = useTimeZone()
const phone = useIsPhone()
const { state, device, data, error, refresh, turnOn, turnOff } = usePush()

const others = computed(() => data.value?.devices.filter(item => item.id !== device.value?.id) ?? [])
const date = (value: string) => formatDate(value, locale.value, zone.value)

const status = computed(() => {
  if (!state.value) return ''
  if (state.value === 'unsupported') return t('account.push.unsupported')
  const name = device.value?.name ?? deviceName(navigator.userAgent)
  if (state.value !== 'on' || phone.value) return t(`account.push.${state.value}`, { name })
  return t('account.push.onSince', { name, date: date(device.value!.createdAt) })
})

function lastNotified({ lastNotifiedAt }: PushDevice) {
  if (!lastNotifiedAt) return t('account.push.notNotified')
  if (date(lastNotifiedAt) === date(new Date().toISOString())) return t('account.push.notifiedToday')
  return t('account.push.lastNotified', { date: date(lastNotifiedAt) })
}

const switching = ref(false)
const switchFailed = ref(false)
async function toggle(on: boolean) {
  if (switching.value) return
  switching.value = true
  switchFailed.value = false
  try {
    await (on ? turnOn() : turnOff())
  } catch {
    switchFailed.value = true
  } finally {
    switching.value = false
  }
}

const removing = ref<PushDevice>()
const pending = ref(false)
const failed = ref(false)
const confirmButton = useTemplateRef('confirmButton')

function focusConfirm(event: Event) {
  event.preventDefault()
  confirmButton.value?.$el.focus()
}

async function remove() {
  if (!removing.value || pending.value) return
  pending.value = true
  failed.value = false
  try {
    await $fetch(`/api/push/subscriptions/${removing.value.id}`, { method: 'DELETE' })
    removing.value = undefined
  } catch {
    failed.value = true
  } finally {
    pending.value = false
  }
  // Also after a failure: it may have been removed in another tab.
  await refresh()
}
</script>

<template>
  <div class="flex max-w-xl flex-col gap-5">
    <h1 class="text-2xl font-semibold tracking-tight text-highlighted">
      {{ t('account.push.title') }}
    </h1>
    <div class="flex flex-col gap-1">
      <h2 class="text-base font-semibold text-highlighted max-lg:sr-only">
        {{ t('account.push.due') }}
      </h2>
      <p class="text-sm text-muted">
        {{ t('account.push.intro') }}
      </p>
    </div>

    <div
      v-if="error"
      role="alert"
    >
      {{ t('account.push.loadError') }}
      <UButton
        variant="outline"
        @click="refresh()"
      >
        {{ t('account.retry') }}
      </UButton>
    </div>
    <template v-else-if="state">
      <div class="flex items-center gap-3 rounded-xl border border-default bg-elevated px-4 py-3.5">
        <span class="grid size-9 flex-none place-items-center rounded-lg bg-default text-muted">
          <UIcon
            :name="phone ? 'i-tabler-device-mobile' : 'i-tabler-device-laptop'"
            class="size-4.5"
          />
        </span>
        <div class="flex min-w-0 flex-1 flex-col gap-0.5">
          <span class="text-sm font-semibold text-highlighted">{{ t(phone ? 'account.push.thisPhone' : 'account.push.thisBrowser') }}</span>
          <span class="text-xs wrap-anywhere text-muted">{{ status }}</span>
        </div>
        <USwitch
          v-if="state === 'on' || state === 'off'"
          :model-value="state === 'on'"
          :loading="switching"
          :disabled="switching"
          :aria-label="t('account.push.toggle')"
          @update:model-value="toggle"
        />
      </div>
      <p
        v-if="switchFailed"
        role="alert"
        class="text-sm text-error"
      >
        {{ t('account.push.failed') }}
      </p>
      <p
        v-if="state === 'off'"
        class="text-xs text-muted"
      >
        {{ t('account.push.ask') }}
      </p>

      <div
        v-else-if="state !== 'on'"
        role="status"
        class="flex items-start gap-2.5 rounded-xl border px-3.5 py-3 text-[13px] text-muted"
        :class="state === 'blocked' ? 'border-transparent bg-warning/10' : 'border-default bg-elevated'"
      >
        <UIcon
          :name="{ blocked: 'i-tabler-bell-off', install: 'i-tabler-square-plus', unsupported: 'i-tabler-info-circle' }[state]"
          class="mt-0.5 size-4.5 flex-none"
          :class="{ 'text-warning': state === 'blocked' }"
        />
        <div v-if="state === 'unsupported'">
          <b class="block font-semibold text-highlighted">{{ t('account.push.noSupport.title') }}</b>
          <i18n-t
            keypath="account.push.noSupport.text"
            scope="global"
          >
            <template #today>
              <ULink
                to="/today"
                class="text-primary underline"
              >
                {{ t('today.title') }}
              </ULink>
            </template>
          </i18n-t>
        </div>
        <div v-else-if="state === 'blocked' && phone">
          <b class="block font-semibold text-highlighted">{{ t('account.push.blockedPhone.title') }}</b>
          {{ t('account.push.blockedPhone.text') }}
        </div>
        <div v-else>
          <template
            v-for="key in [state === 'blocked' ? 'blockedBrowser' : 'installApp']"
            :key="key"
          >
            <b class="block font-semibold text-highlighted">{{ t(`account.push.${key}.title`) }}</b>
            {{ t(`account.push.${key}.text`) }}
            <ol class="mt-1.5 list-decimal ps-4.5">
              <li
                v-for="step in [1, 2, 3]"
                :key="step"
              >
                {{ t(`account.push.${key}.step${step}`) }}
              </li>
            </ol>
          </template>
        </div>
      </div>

      <section
        v-if="others.length"
        class="flex flex-col gap-2.5"
      >
        <h2 class="text-xs font-semibold tracking-wider text-muted uppercase">
          {{ t('account.push.others') }}
        </h2>
        <ul
          :aria-label="t('account.push.others')"
          class="divide-y divide-default rounded-xl border border-default bg-elevated"
        >
          <li
            v-for="item in others"
            :key="item.id"
            class="flex items-center gap-3 px-4 py-3"
          >
            <span class="grid size-9 flex-none place-items-center rounded-lg bg-default text-muted">
              <UIcon
                :name="/iPhone|iPad|Android/.test(item.name) ? 'i-tabler-device-mobile' : 'i-tabler-device-laptop'"
                class="size-4.5"
              />
            </span>
            <div class="flex min-w-0 flex-1 flex-col gap-0.5">
              <span class="text-[13px] font-medium wrap-anywhere text-highlighted">{{ item.name }}</span>
              <span class="text-xs text-muted">{{ t('account.push.added', { date: date(item.createdAt) }) }} · {{ lastNotified(item) }}</span>
            </div>
            <UButton
              color="neutral"
              variant="outline"
              class="text-error max-lg:h-11 max-lg:rounded-[10px] max-lg:px-3.5"
              :aria-label="t('account.push.removeDevice', { name: item.name })"
              @click="failed = false; removing = item"
            >
              {{ t('account.push.remove') }}
            </UButton>
          </li>
        </ul>
        <p class="text-xs text-muted">
          {{ t('account.push.removeHint') }}
        </p>
      </section>
    </template>

    <UModal
      :open="!!removing"
      :title="t('account.push.confirm', { name: removing?.name })"
      :description="t('account.push.warning')"
      :dismissible="!pending"
      :close="false"
      :content="{ onOpenAutoFocus: focusConfirm }"
      @update:open="removing = undefined"
    >
      <template #footer>
        <p
          v-if="failed"
          role="alert"
          class="text-sm text-error"
        >
          {{ t('account.push.removeFailed') }}
        </p>
        <UButton
          class="ms-auto"
          variant="ghost"
          color="neutral"
          :disabled="pending"
          @click="removing = undefined"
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
          @click="remove"
        >
          {{ t('account.push.remove') }}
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
