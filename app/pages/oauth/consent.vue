<script setup lang="ts">
import type { FetchError } from 'ofetch'
import type { OAuthRequestResponse } from '#shared/contracts/oauth-consent'
import { authClient } from '~~/lib/auth-client'

const { t } = useI18n()
const route = useRoute()

// The server signed this query, so it goes back as it is.
const query = route.fullPath.split('?')[1] ?? ''
const { data: request, refresh } = await useFetch<OAuthRequestResponse>(`/api/oauth/consent?${query}`)
const { data: session } = await authClient.useSession(useFetch)

type Access = { read: boolean, write: boolean }
const choices = ref<Record<string, Access>>({})
const canWrite = (role: string) => role !== 'viewer'
watch(request, (now) => {
  // Loading the projects again keeps what is ticked, except what the person's role no longer allows.
  choices.value = Object.fromEntries(now?.projects.map(({ projectId, role, ...current }) => {
    const { read, write } = choices.value[projectId] ?? current
    return [projectId, { read, write: write && canWrite(role) }]
  }) ?? [])
}, { immediate: true })
const chosen = computed(() => Object.entries(choices.value)
  .filter(([, { read, write }]) => read || write)
  .map(([projectId, access]) => ({ projectId, ...access })))
// Set once, so loading the request again keeps it as well.
const canCreateProjects = ref(request.value?.canCreateProjects ?? false)
const allowed = computed(() => canCreateProjects.value || chosen.value.length > 0)

const pending = ref<'allow' | 'deny'>()
const error = ref('')

async function answer(accept: boolean) {
  if (pending.value || !request.value || (accept && !allowed.value)) return
  pending.value = accept ? 'allow' : 'deny'
  error.value = ''
  try {
    const { url } = await $fetch('/api/oauth/consent', {
      method: 'POST',
      body: accept ? { query, accept, projects: chosen.value, canCreateProjects: canCreateProjects.value } : { query, accept }
    })
    // Stays pending: the browser is on its way to the app.
    await navigateTo(url, { external: true })
  } catch (failure) {
    error.value = t((failure as FetchError).status === 403 ? 'oauth.changed' : 'oauth.error')
    // The request may have expired or a role may have changed since the page opened; the page then shows that.
    await refresh()
    pending.value = undefined
  }
}

async function logOut() {
  await turnOffPush()
  await authClient.signOut()
  await reloadNuxtApp()
}

defineShortcuts({
  // On a button or link Enter presses that one, and on a checkbox it submits the form.
  enter: () => {
    if (document.activeElement === document.body) void answer(true)
  },
  escape: { usingInput: true, handler: () => void answer(false) }
})
definePageMeta({ layout: 'auth' })
useSeoMeta({ title: () => request.value ? t('oauth.title', { app: request.value.app.name }) : t('oauth.invalid.title') })
</script>

<template>
  <AuthCard class="max-w-130!">
    <div
      v-if="!request"
      class="flex flex-col gap-4"
    >
      <div class="flex flex-col gap-1.5">
        <h1 class="text-lg/6 font-semibold text-highlighted">
          {{ t('oauth.invalid.title') }}
        </h1>
        <p class="text-sm text-muted">
          {{ t('oauth.invalid.text') }}
        </p>
      </div>
      <UButton
        to="/"
        color="neutral"
        variant="outline"
        block
        class="h-11 rounded-[10px]"
      >
        {{ t('oauth.home') }}
      </UButton>
    </div>

    <form
      v-else
      class="flex flex-col gap-5"
      @submit.prevent="answer(true)"
    >
      <div class="flex items-center gap-3.5">
        <span
          class="grid size-11 flex-none place-items-center rounded-[10px] bg-primary/15 text-sm font-bold text-primary"
          aria-hidden="true"
        >{{ Array.from(request.app.name).slice(0, 2).join('') }}</span>
        <div class="flex min-w-0 flex-col gap-0.5">
          <h1 class="text-lg/6 font-semibold wrap-anywhere text-highlighted">
            {{ t('oauth.title', { app: request.app.name }) }}
          </h1>
          <p class="text-[13px] text-muted">
            {{ t('oauth.lead') }}
          </p>
        </div>
      </div>

      <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-[13px]">
        <dt class="text-muted">
          {{ t('oauth.app') }}
        </dt>
        <dd class="wrap-anywhere">
          {{ request.app.name }} <span class="text-muted">· {{ request.app.host }}</span>
        </dd>
        <dt class="text-muted">
          {{ t('oauth.redirect') }}
        </dt>
        <dd class="font-mono wrap-anywhere">
          {{ request.redirectUri }}
        </dd>
      </dl>
      <USeparator />

      <div class="flex flex-col gap-3">
        <div class="flex flex-col gap-1">
          <h2 class="text-[13px] font-semibold text-highlighted">
            {{ t('oauth.choose') }}
          </h2>
          <p class="text-xs text-muted">
            {{ t('oauth.chooseHint') }}
          </p>
        </div>
        <div
          v-if="request.projects.length"
          class="divide-y divide-default rounded-lg border border-default"
        >
          <fieldset
            v-for="project in request.projects"
            :key="project.projectId"
            class="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2"
          >
            <legend class="sr-only">
              {{ project.name }}
            </legend>
            <div class="flex min-w-28 flex-1 flex-col gap-0.5 text-sm">
              <span class="flex items-center gap-2">
                <span class="text-[11px] font-bold text-primary">{{ project.prefix }}</span>
                <span class="wrap-anywhere">{{ project.name }}</span>
              </span>
              <span
                :id="`role-${project.projectId}`"
                class="text-xs text-muted"
              >{{ canWrite(project.role) ? t(`projects.roles.${project.role}`) : t('oauth.viewer') }}</span>
            </div>
            <div class="flex gap-3">
              <label
                v-for="capability in (['read', 'write'] as const)"
                :key="capability"
                class="inline-flex min-h-11 items-center gap-2 text-[13px] has-disabled:opacity-50"
              >
                <input
                  v-model="choices[project.projectId]![capability]"
                  type="checkbox"
                  class="size-4 accent-primary"
                  :disabled="capability === 'write' && !canWrite(project.role)"
                  :aria-describedby="capability === 'write' && !canWrite(project.role) ? `role-${project.projectId}` : undefined"
                >
                {{ t(`account.${capability}`) }}
              </label>
            </div>
          </fieldset>
        </div>
        <AccountCreateProjects v-model="canCreateProjects" />
      </div>

      <UAlert
        v-if="error"
        color="error"
        :description="error"
        role="alert"
      />
      <div class="flex flex-wrap gap-2">
        <UButton
          color="neutral"
          variant="outline"
          class="h-11 flex-[1_1_140px] justify-center rounded-[10px] text-sm font-semibold"
          :loading="pending === 'deny'"
          :disabled="!!pending"
          @click="answer(false)"
        >
          {{ t('oauth.deny') }}
          <UKbd
            value="escape"
            aria-hidden="true"
          />
        </UButton>
        <UButton
          type="submit"
          class="h-11 flex-[1_1_200px] justify-center rounded-[10px] text-sm font-semibold"
          :class="{ 'border border-dashed border-accented': !allowed }"
          :color="allowed ? 'primary' : 'neutral'"
          :variant="allowed ? 'solid' : 'ghost'"
          :loading="pending === 'allow'"
          :disabled="!!pending || !allowed"
        >
          {{ t('oauth.allow') }}
          <UKbd
            v-if="allowed"
            value="enter"
            variant="onPrimary"
            aria-hidden="true"
          />
        </UButton>
      </div>
    </form>

    <p
      v-if="request && session"
      class="text-center text-xs wrap-anywhere text-muted"
    >
      {{ t('join.signedInAs', { email: session.user.email }) }}
      <UButton
        variant="link"
        class="p-0 text-xs"
        @click="logOut"
      >
        {{ t('join.notYou') }}
      </UButton>
    </p>
  </AuthCard>
</template>
