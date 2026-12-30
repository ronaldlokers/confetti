<script setup lang="ts">
import type { InvitePreview } from '#shared/contracts/invite'
import { authClient } from '~~/lib/auth-client'

const { t, d } = useI18n()
useSeoMeta({ title: () => t('join.tab') })
const route = useRoute()
const secret = computed(() => String(route.params.secret))
const returnTo = computed(() => ({ redirect: route.path }))

// Client only: the answer sets the cookie that lets someone register while registration is closed.
const { data: preview, status, refresh } = await useFetch<InvitePreview>(() => `/api/v1/invites/${secret.value}`, { server: false })
const { data: session } = await authClient.useSession(useFetch)

const pending = ref(false)
const error = ref('')

async function join() {
  pending.value = true
  error.value = ''
  try {
    const result = await $fetch<{ projectId: string }>(`/api/v1/invites/${secret.value}/join`, { method: 'POST' })
    await navigateTo(`/projects/${result.projectId}`)
  } catch {
    // The link may have stopped working since the page opened; the page then says why.
    error.value = t('join.error')
    await refresh()
  } finally {
    pending.value = false
  }
}

async function logOut() {
  await turnOffPush()
  await authClient.signOut()
  await reloadNuxtApp()
}

const reason = computed(() => preview.value && preview.value.state !== 'active' ? preview.value.state : undefined)
const active = computed(() => preview.value?.state === 'active' ? preview.value : undefined)

function joinFromKeyboard() {
  if (active.value && session.value && !active.value.member) void join()
}
defineShortcuts({ enter: joinFromKeyboard })
definePageMeta({ layout: 'auth' })
</script>

<template>
  <AuthCard>
    <div
      v-if="status === 'pending' || !preview"
      class="h-40"
      aria-busy="true"
    />

    <div
      v-else-if="reason"
      class="flex flex-col items-start gap-4"
    >
      <span class="grid size-11 place-items-center rounded-[10px] bg-accented text-muted">
        <UIcon
          :name="reason === 'expired' ? 'i-tabler-clock-x' : reason === 'revoked' ? 'i-tabler-ban' : reason === 'used' ? 'i-tabler-hourglass-empty' : 'i-tabler-link-off'"
          class="size-5.5"
          aria-hidden="true"
        />
      </span>
      <div class="flex flex-col gap-1.5">
        <h1 class="text-lg/6 font-semibold text-highlighted">
          {{ t(`join.${reason}.title`) }}
        </h1>
        <p class="text-sm text-muted">
          {{ t(`join.${reason}.text`) }}
        </p>
      </div>
      <UButton
        to="/"
        color="neutral"
        variant="outline"
        block
        class="h-11 rounded-[10px]"
      >
        {{ t('join.home') }}
      </UButton>
    </div>

    <template v-else-if="active">
      <div class="flex items-center gap-3.5">
        <span
          class="grid size-11 flex-none place-items-center rounded-[10px] bg-primary/15 text-sm font-bold text-primary"
          aria-hidden="true"
        >{{ active.project.prefix }}</span>
        <div class="flex min-w-0 flex-col gap-0.5">
          <span class="text-[13px] text-muted">{{ session ? t('join.leadSignedIn', { name: session.user.name }) : t('join.lead') }}</span>
          <h1 class="truncate text-lg/6 font-semibold text-highlighted">
            {{ active.project.name }}
          </h1>
        </div>
      </div>
      <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-[13px]">
        <dt class="text-dimmed">
          {{ t('join.role') }}
        </dt>
        <dd>
          <span class="rounded-md bg-elevated px-2 py-0.5 text-xs font-medium">{{ t(`projects.members.roles.${active.role}`) }}</span>
          <span class="text-muted"> · {{ t(`projects.members.roleDescriptions.${active.role}`) }}</span>
        </dd>
        <template v-if="active.createdBy">
          <dt class="text-dimmed">
            {{ t('join.invitedBy') }}
          </dt>
          <dd>{{ active.createdBy }}</dd>
        </template>
        <dt class="text-dimmed">
          {{ t('join.expires') }}
        </dt>
        <dd>{{ d(new Date(active.expiresAt), { month: 'short', day: 'numeric' }) }}</dd>
      </dl>
      <USeparator />

      <div
        v-if="session && active.member"
        class="flex flex-col gap-4"
      >
        <p class="flex items-start gap-2.5 text-sm text-muted">
          <UIcon
            name="i-tabler-check"
            class="mt-0.5 size-4.5 flex-none text-success"
            aria-hidden="true"
          />
          {{ t('join.already') }}
        </p>
        <UButton
          :to="`/projects/${active.project.id}`"
          block
          class="h-11 rounded-[10px] text-sm font-semibold"
        >
          {{ t('join.open', { name: active.project.name }) }}
        </UButton>
      </div>

      <div
        v-else-if="session"
        class="flex flex-col gap-4"
      >
        <UAlert
          v-if="error"
          color="error"
          :description="error"
          role="alert"
        />
        <UButton
          block
          class="h-11 rounded-[10px] text-sm font-semibold"
          :loading="pending"
          @click="join"
        >
          {{ t('join.join', { name: active.project.name }) }}
          <UKbd
            value="enter"
            variant="onPrimary"
            aria-hidden="true"
          />
        </UButton>
        <p class="text-center text-[13px] text-muted">
          {{ t('join.signedInAs', { email: session.user.email }) }}
          <UButton
            variant="link"
            class="p-0 text-[13px]"
            @click="logOut"
          >
            {{ t('join.notYou') }}
          </UButton>
        </p>
      </div>

      <div
        v-else
        class="flex flex-col gap-3"
      >
        <UButton
          :to="{ path: '/login', query: returnTo }"
          block
          class="h-11 rounded-[10px] text-sm font-semibold"
        >
          {{ t('join.logIn') }}
        </UButton>
        <UButton
          :to="{ path: '/register', query: returnTo }"
          color="neutral"
          variant="outline"
          block
          class="h-11 rounded-[10px] text-sm font-semibold"
        >
          {{ t('join.register') }}
        </UButton>
      </div>
    </template>
  </AuthCard>
</template>
