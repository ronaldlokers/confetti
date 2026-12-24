<script setup lang="ts">
import type { ProjectResponse } from '#shared/contracts/project'

const { t, locale } = useI18n()
const zone = useTimeZone()
const { data: tokens, error, refresh } = await useFetch('/api/v1/tokens', {
  key: 'account-tokens',
  transform: tokens => tokens.filter(token => !token.revokedAt)
})
const { data: projects } = useNuxtData<ProjectResponse[]>('sidebar-projects')
const creating = ref(false)
const revoking = ref<{ id: string, name: string }>()
const pending = ref(false)
const failed = ref(false)
const date = (value: string) => new Date(value).toLocaleDateString(locale.value, {
  timeZone: zone.value, month: 'short', day: 'numeric', year: 'numeric'
})

async function revoke() {
  if (!revoking.value) return
  pending.value = true
  failed.value = false
  try {
    await $fetch(`/api/v1/tokens/${revoking.value.id}`, { method: 'DELETE' })
    revoking.value = undefined
    await refresh()
  } catch {
    failed.value = true
  } finally {
    pending.value = false
  }
}
</script>

<template>
  <div class="space-y-6">
    <div class="space-y-3">
      <h1 class="text-2xl font-semibold tracking-tight text-highlighted">
        {{ t('account.tokens') }}
      </h1>
      <p class="max-w-xl text-sm text-muted">
        {{ t('account.intro') }}
        <ApiReferenceLink />
      </p>
      <UButton
        icon="i-tabler-plus"
        :disabled="!projects?.length"
        @click="creating = true"
      >
        {{ t('account.newToken') }}
      </UButton>
    </div>
    <div
      v-if="error"
      role="alert"
    >
      {{ t('account.loadError') }}
      <UButton
        variant="outline"
        @click="refresh()"
      >
        {{ t('account.retry') }}
      </UButton>
    </div>
    <div
      v-else-if="tokens?.length"
      class="overflow-x-auto rounded-xl border border-default bg-elevated"
    >
      <table class="w-full min-w-[650px] text-left text-[13px] [&_td]:px-3 [&_td]:py-4 [&_th]:px-3 [&_th]:py-3 [&_th]:font-medium">
        <thead class="text-xs text-muted">
          <tr>
            <th
              v-for="column in ['tokenLabel', 'project', 'capabilities', 'created', 'lastUsed', 'expires']"
              :key="column"
              scope="col"
            >
              {{ t('account.' + column) }}
            </th>
            <th scope="col">
              <span class="sr-only">{{ t('account.revoke') }}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          <template
            v-for="token in tokens"
            :key="token.id"
          >
            <tr
              v-for="(scope, index) in token.projects.length ? token.projects : [null]"
              :key="scope?.projectId"
              class="border-t border-default"
            >
              <td
                v-if="!index"
                :rowspan="token.projects.length || 1"
                class="max-w-40 font-semibold wrap-anywhere"
              >
                {{ token.name }}
              </td>
              <td>
                <span
                  v-if="scope"
                  class="flex items-center gap-2 wrap-anywhere"
                ><ProjectTile
                  :prefix="scope.prefix"
                  current
                />{{ scope.name }}</span><span v-else>—</span>
              </td>
              <td>
                <div class="flex flex-wrap gap-1 text-xs text-muted">
                  <span
                    v-if="scope?.access.read"
                    class="rounded bg-tint px-2 py-0.5 lowercase"
                  >{{ t('account.read') }}</span>
                  <span
                    v-if="scope?.access.write"
                    class="rounded bg-tint px-2 py-0.5 lowercase"
                  >{{ t('account.write') }}</span>
                </div>
                <p
                  v-if="scope && (scope.access.read !== scope.read || scope.access.write !== scope.write)"
                  class="mt-1 text-xs text-warning"
                >
                  {{ scope.role ? t('account.reducedByRole', { role: t(`account.role.${scope.role}`) }) : t('account.noAccess') }}
                </p>
              </td>
              <template v-if="!index">
                <td
                  :rowspan="token.projects.length || 1"
                  class="text-muted"
                >
                  {{ date(token.createdAt) }}
                </td>
                <td
                  :rowspan="token.projects.length || 1"
                  class="text-muted"
                >
                  {{ token.lastUsedAt ? date(token.lastUsedAt) : t('account.never') }}
                </td>
                <td
                  :rowspan="token.projects.length || 1"
                  :class="Date.parse(token.expiresAt) <= Date.now() ? 'text-error' : 'text-muted'"
                >
                  <span v-if="Date.parse(token.expiresAt) <= Date.now()">{{ t('account.expired') }}</span>
                  {{ date(token.expiresAt) }}
                </td>
                <td
                  :rowspan="token.projects.length || 1"
                  class="text-right"
                >
                  <UButton
                    color="neutral"
                    variant="outline"
                    size="sm"
                    :class="{ 'text-error': Date.parse(token.expiresAt) > Date.now() }"
                    @click="failed = false; revoking = token"
                  >
                    {{ t('account.revoke') }}
                  </UButton>
                </td>
              </template>
            </tr>
          </template>
        </tbody>
      </table>
    </div>
    <div
      v-else
      class="flex flex-col items-center gap-3 rounded-xl border border-dashed border-accented p-8 text-sm text-muted"
    >
      <UIcon
        name="i-tabler-key"
        class="size-7 text-primary"
      />
      {{ t(projects?.length ? 'account.empty' : 'account.noProjects') }}
      <UButton
        v-if="!projects?.length"
        to="/projects/new"
      >
        {{ t('navigation.newProject') }}
      </UButton>
    </div>
    <p
      v-if="tokens?.length"
      class="text-[13px] text-muted"
    >
      {{ t('account.revocationHint') }}
    </p>
    <AccountNewToken
      v-if="creating && projects"
      :projects="projects"
      @close="creating = false"
      @created="refresh()"
    />
    <UModal
      :open="!!revoking"
      :title="t('account.confirm', { name: revoking?.name })"
      :description="t('account.warning')"
      :dismissible="!pending"
      :close="!pending"
      @update:open="revoking = undefined"
    >
      <template #footer>
        <p
          v-if="failed"
          role="alert"
          class="text-sm text-error"
        >
          {{ t('account.failed') }}
        </p>
        <UButton
          class="ms-auto"
          variant="ghost"
          color="neutral"
          :disabled="pending"
          @click="revoking = undefined"
        >
          {{ t('account.cancel') }}
        </UButton>
        <UButton
          color="error"
          :loading="pending"
          @click="revoke"
        >
          {{ t('account.revoke') }}
        </UButton>
      </template>
    </UModal>
  </div>
</template>
