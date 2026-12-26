<script setup lang="ts">
import type { ProjectResponse } from '#shared/contracts/project'

const props = defineProps<{ projects: ProjectResponse[] }>()
const emit = defineEmits<{ close: [], created: [] }>()
const { t } = useI18n()
const name = ref('')
const duration = ref('90')
const customDate = ref('')
const today = dayKey(new Date().toISOString(), Intl.DateTimeFormat().resolvedOptions().timeZone)
const scopes = reactive(props.projects.map(({ id, name }) => ({ projectId: id, name, read: false, write: false })))
const selected = computed(() => scopes.filter(scope => scope.read || scope.write))
const canCreateProjects = ref(false)
const allowed = computed(() => canCreateProjects.value || selected.value.length > 0)
const pending = ref(false)
const error = ref('')

const secret = ref('')
const copied = ref(false)
const secretInput = useTemplateRef('secretInput')

async function copy() {
  try {
    await navigator.clipboard.writeText(secret.value)
    copied.value = true
    error.value = ''
  } catch {
    secretInput.value?.select()
    error.value = t('account.copyFailed')
  }
}

async function create() {
  if (!name.value.trim() || !allowed.value || pending.value) return
  const expires = duration.value === 'custom' ? new Date(`${customDate.value}T23:59:59.999`) : new Date()
  if (duration.value === 'year') expires.setFullYear(expires.getFullYear() + 1)
  else if (duration.value !== 'custom') expires.setDate(expires.getDate() + Number(duration.value))

  pending.value = true
  error.value = ''
  try {
    const result = await $fetch('/api/v1/tokens', {
      method: 'POST',
      body: {
        name: name.value.trim(),
        expiresAt: expires.toISOString(),
        projects: selected.value.map(({ projectId, read, write }) => ({ projectId, read, write })),
        canCreateProjects: canCreateProjects.value
      }
    })
    secret.value = result.secret
    emit('created')
    await nextTick()
    secretInput.value?.focus()
  } catch {
    error.value = t('account.failed')
  } finally {
    pending.value = false
  }
}
</script>

<template>
  <UModal
    open
    :title="t(secret ? 'account.secretTitle' : 'account.newToken')"
    :description="t(secret ? 'account.secretHint' : 'account.intro')"
    :dismissible="!pending"
    :close="!pending"
    @update:open="emit('close')"
  >
    <template #body>
      <div
        v-if="secret"
        class="flex flex-wrap gap-2"
      >
        <input
          ref="secretInput"
          :value="secret"
          :aria-label="t('account.secretTitle')"
          readonly
          autocomplete="off"
          class="h-[38px] min-w-0 flex-auto rounded-lg border border-default bg-default px-3 font-mono text-sm sm:w-56"
          @focus="secretInput?.select()"
        >
        <UButton
          :icon="copied ? 'i-tabler-check' : 'i-tabler-copy'"
          @click="copy"
        >
          {{ t(copied ? 'account.copied' : 'account.copy') }}
        </UButton>
        <UButton
          color="neutral"
          variant="outline"
          @click="emit('close')"
        >
          {{ t('account.done') }}
        </UButton>
        <McpSetup
          :secret="secret"
          class="mt-3 w-full"
        />
      </div>
      <form
        v-else
        class="space-y-5"
        @submit.prevent="create"
      >
        <UFormField :label="t('account.tokenName')">
          <UInput
            v-model="name"
            autofocus
            required
            maxlength="100"
            class="w-full"
            :ui="{ base: 'h-[38px]' }"
          />
        </UFormField>
        <label class="flex flex-col gap-1.5 text-sm font-medium">
          {{ t('account.expiration') }}
          <select
            v-model="duration"
            class="h-[38px] rounded-lg border border-accented bg-default px-2"
          >
            <option
              v-for="days in [7, 30, 90, 180]"
              :key="days"
              :value="String(days)"
            >{{ t('account.days', { count: days }) }}</option>
            <option value="year">{{ t('account.year') }}</option>
            <option value="custom">{{ t('account.custom') }}</option>
          </select>
        </label>
        <UFormField
          v-if="duration === 'custom'"
          :label="t('account.date')"
          :help="t('account.dateHint')"
        >
          <UInput
            v-model="customDate"
            type="date"
            :min="today"
            required
            class="w-full"
            :ui="{ base: 'h-[38px]' }"
          />
        </UFormField>
        <fieldset
          v-if="scopes.length"
          class="text-sm"
        >
          <legend class="font-medium">
            {{ t('account.access') }}
          </legend>
          <p class="mb-2 text-xs text-muted">
            {{ t('account.permissions') }}
          </p>
          <div class="max-h-56 divide-y divide-default overflow-auto rounded-lg border border-default">
            <div
              v-for="scope in scopes"
              :key="scope.projectId"
              class="flex flex-wrap items-center gap-3 p-3"
            >
              <span class="min-w-0 flex-1 wrap-anywhere">{{ scope.name }}</span>
              <label
                v-for="cap in (['read', 'write'] as const)"
                :key="cap"
                class="inline-flex min-h-6 cursor-pointer items-center gap-1.5"
              >
                <input
                  v-model="scope[cap]"
                  type="checkbox"
                  class="size-4 accent-primary"
                >
                {{ t('account.' + cap) }}
                <span class="sr-only">{{ scope.name }}</span>
              </label>
            </div>
          </div>
        </fieldset>
        <AccountCreateProjects v-model="canCreateProjects" />
        <div class="flex justify-end gap-2">
          <UButton
            color="neutral"
            variant="ghost"
            :disabled="pending"
            @click="emit('close')"
          >
            {{ t('account.cancel') }}
          </UButton>
          <UButton
            type="submit"
            :loading="pending"
            :disabled="!name.trim() || !allowed"
          >
            {{ t('account.create') }}
          </UButton>
        </div>
      </form>
      <p
        v-if="error"
        role="alert"
        class="mt-2 text-sm text-error"
      >
        {{ error }}
      </p>
    </template>
  </UModal>
</template>
