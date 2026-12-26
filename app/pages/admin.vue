<script setup lang="ts">
import type { AdministratorListResponse, AdminUserListResponse } from '#shared/contracts/admin'

const { t, locale } = useI18n()
useSeoMeta({ title: () => t('admin.title') })
const me = useSessionUser()
const zone = useTimeZone()
const now = useNow()

const { data, error, refresh } = await useFetch<AdminUserListResponse>('/api/v1/admin/users', { key: 'admin-users' })
const forbidden = computed(() => error.value?.statusCode === 403)
const { data: administrators } = await useAsyncData('administrator-names', async () =>
  forbidden.value ? await useRequestFetch()<AdministratorListResponse>('/api/v1/admin/administrators') : null)

const search = ref('')
const users = computed(() => data.value?.items ?? [])
const shown = computed(() => {
  const term = search.value.trim().toLocaleLowerCase()
  return users.value.filter(user => `${user.name} ${user.email}`.toLocaleLowerCase().includes(term))
})
const adminCount = computed(() => users.value.filter(user => user.isAdmin).length)

function activity(user: AdminUserListResponse['items'][number]) {
  if (!user.lastActiveAt) return t('admin.signedOut', { date: formatDate(user.createdAt, locale.value, zone.value) })
  if (dayKey(user.lastActiveAt, zone.value) === dayKey(new Date(now.value).toISOString(), zone.value)) return t('admin.activeToday')
  return t('admin.active', { date: formatDate(user.lastActiveAt, locale.value, zone.value) })
}

// Kept while the dialog closes, so its text does not change on the way out.
const change = ref<{ id: string, name: string, grant: boolean }>()
const confirmOpen = ref(false)
const pending = ref(false)
const failed = ref(false)
const confirmButton = useTemplateRef('confirmButton')

function ask(user: { id: string, name: string }, grant: boolean) {
  change.value = { id: user.id, name: user.name, grant }
  failed.value = false
  confirmOpen.value = true
}

function focusConfirm(event: Event) {
  event.preventDefault()
  confirmButton.value?.$el.focus()
}

async function save() {
  if (!change.value || pending.value) return
  const { id, grant } = change.value
  pending.value = true
  failed.value = false
  try {
    await $fetch(`/api/v1/admin/users/${id}/admin`, { method: grant ? 'PUT' : 'DELETE' })
    // Without the role this page and the menu item are gone: load the app again.
    if (!grant && id === me.value?.id) return reloadNuxtApp({ path: '/' })
    confirmOpen.value = false
  } catch {
    failed.value = true
  } finally {
    pending.value = false
  }
  // Also after a failure: someone else may have changed the roles.
  await refresh()
}
</script>

<template>
  <AppPage :breadcrumb="[{ label: t('admin.title'), to: '/admin' }, ...forbidden ? [] : [{ label: t('admin.users') }]]">
    <div class="mx-auto flex w-full max-w-[860px] flex-col gap-4 px-4 py-6 sm:px-6 lg:gap-6 lg:py-9">
      <div
        v-if="forbidden"
        class="flex flex-col items-center gap-3 py-12 text-center"
      >
        <UIcon
          name="i-tabler-lock"
          class="size-7 text-dimmed"
          aria-hidden="true"
        />
        <h1 class="text-xl font-semibold text-highlighted">
          {{ t('admin.noAccess.title') }}
        </h1>
        <p class="max-w-105 text-sm text-muted">
          {{ t('admin.noAccess.text') }}
        </p>
        <p
          v-if="administrators?.names.length"
          class="text-sm text-muted"
        >
          {{ t('admin.noAccess.names', { names: administrators.names.join(', ') }) }}
        </p>
        <UButton
          to="/"
          color="neutral"
          variant="outline"
          icon="i-tabler-arrow-left"
        >
          {{ t('admin.noAccess.back') }}
        </UButton>
      </div>
      <div
        v-else-if="error"
        role="alert"
        class="flex items-center gap-3"
      >
        {{ t('admin.loadError') }}
        <UButton
          variant="outline"
          @click="refresh()"
        >
          {{ t('admin.retry') }}
        </UButton>
      </div>
      <template v-else>
        <div class="flex flex-col gap-1.5">
          <h1 class="text-2xl font-semibold tracking-tight text-highlighted">
            {{ t('admin.users') }}
          </h1>
          <p class="text-sm text-muted">
            {{ t('admin.intro') }}
          </p>
        </div>
        <p class="flex items-start gap-2.5 rounded-xl border border-default bg-elevated px-3.5 py-3 text-[13px] text-muted">
          <UIcon
            name="i-tabler-info-circle"
            class="mt-px size-4 shrink-0"
            aria-hidden="true"
          />
          <span>{{ t('admin.note') }}</span>
        </p>
        <div class="flex flex-wrap items-center justify-between gap-3">
          <UInput
            v-model="search"
            type="search"
            icon="i-tabler-search"
            :placeholder="t('admin.search')"
            :aria-label="t('admin.searchLabel')"
            class="w-full sm:w-72"
          />
          <span class="text-[13px] text-dimmed">{{ t('admin.count', { count: users.length }, users.length) }} · {{ t('admin.adminCount', { count: adminCount }, adminCount) }}</span>
        </div>
        <section
          aria-labelledby="users-heading"
          class="rounded-xl border border-default bg-elevated"
        >
          <h2
            id="users-heading"
            class="flex items-center gap-2 px-4 py-3 text-[13px] font-semibold"
          >
            {{ t('admin.users') }}
            <span class="font-normal text-dimmed">· {{ shown.length }}</span>
          </h2>
          <ul>
            <li
              v-for="user in shown"
              :key="user.id"
              class="flex flex-wrap items-center gap-3 border-t border-default px-4 py-2.5"
              :data-user-row="user.id"
            >
              <span
                aria-hidden="true"
                class="grid size-8 flex-none place-items-center rounded-full text-xs font-semibold text-white"
                :style="{ background: avatarColor(user.name) }"
              >{{ initials(user.name) }}</span>
              <span class="flex min-w-0 flex-[1_1_220px] flex-col">
                <span class="text-sm font-semibold wrap-anywhere">
                  {{ user.name }}
                  <span
                    v-if="user.id === me?.id"
                    class="text-xs font-normal text-dimmed"
                  >{{ t('admin.you') }}</span>
                </span>
                <span class="text-xs wrap-anywhere text-dimmed">{{ user.email }} · {{ activity(user) }}</span>
              </span>
              <span class="ms-auto flex flex-wrap items-center gap-2">
                <UBadge
                  :label="t(user.isAdmin ? 'admin.administrator' : 'admin.member')"
                  :color="user.isAdmin ? 'primary' : 'neutral'"
                  variant="subtle"
                />
                <UButton
                  v-if="user.isAdmin"
                  color="neutral"
                  variant="ghost"
                  class="text-error aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
                  :aria-label="t('admin.removeNamed', { name: user.name })"
                  :aria-disabled="adminCount === 1 || undefined"
                  :aria-describedby="adminCount === 1 ? 'last-admin' : undefined"
                  @click="adminCount > 1 && ask(user, false)"
                >
                  {{ t('admin.remove') }}
                </UButton>
                <UButton
                  v-else
                  color="neutral"
                  variant="ghost"
                  :aria-label="t('admin.makeNamed', { name: user.name })"
                  @click="ask(user, true)"
                >
                  {{ t('admin.make') }}
                </UButton>
              </span>
              <p
                v-if="user.isAdmin && adminCount === 1"
                id="last-admin"
                class="basis-full text-xs text-muted"
              >
                {{ t('admin.lastAdmin') }}
              </p>
            </li>
          </ul>
          <p
            v-if="!shown.length"
            class="border-t border-default px-4 py-3 text-sm text-muted"
          >
            {{ t('admin.noMatches') }}
          </p>
        </section>
      </template>
    </div>

    <UModal
      v-model:open="confirmOpen"
      :title="t(change?.grant ? 'admin.confirmMake' : 'admin.confirmRemove', { name: change?.name })"
      :description="t(change?.grant ? 'admin.confirmMakeText' : 'admin.confirmRemoveText', { name: change?.name })"
      :dismissible="!pending"
      :close="false"
      :content="{ onOpenAutoFocus: focusConfirm }"
    >
      <template #footer>
        <p
          v-if="failed"
          role="alert"
          class="text-sm text-error"
        >
          {{ t('admin.failed') }}
        </p>
        <UButton
          class="ms-auto"
          variant="ghost"
          color="neutral"
          :disabled="pending"
          @click="confirmOpen = false"
        >
          {{ t('admin.cancel') }}
          <UKbd
            value="escape"
            aria-hidden="true"
          />
        </UButton>
        <UButton
          ref="confirmButton"
          :color="change?.grant ? 'primary' : 'error'"
          :loading="pending"
          @click="save"
        >
          {{ t(change?.grant ? 'admin.make' : 'admin.remove') }}
          <UKbd
            value="enter"
            variant="onPrimary"
            aria-hidden="true"
          />
        </UButton>
      </template>
    </UModal>
  </AppPage>
</template>
