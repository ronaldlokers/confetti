<script setup lang="ts">
// Without a mode it is a plain card around the slot: no tabs, no other sign-in methods (the invitation page).
const props = defineProps<{ mode?: 'login' | 'register' }>()
const route = useRoute()
// A sign-in started from an invitation comes back to it.
const redirect = computed(() => typeof route.query.redirect === 'string' ? { redirect: route.query.redirect } : undefined)

// Not on the invitation page: it sets the cookie that changes the answer, and a cached one would hide the register tab.
const { data: options } = await useFetch('/api/sign-in-options', { immediate: !!props.mode })
const registration = computed(() => options.value?.registration !== false)

const otherMode = computed(() => props.mode === 'login' ? 'register' : 'login')
const tabs = [
  { to: '/login', key: 'login' },
  { to: '/register', key: 'register' }
] as const
</script>

<template>
  <div class="mx-auto flex min-h-full w-full max-w-110 flex-col items-center justify-center gap-7 px-5 py-12">
    <div class="relative flex flex-col items-center gap-3.5 text-center">
      <span
        aria-hidden="true"
        class="absolute top-1.5 -left-8.5 h-0.75 w-2 -rotate-30 rounded-xs bg-spark"
      />
      <span
        aria-hidden="true"
        class="absolute top-10 -left-13.5 size-1.5 rounded-full bg-dot"
      />
      <span
        aria-hidden="true"
        class="absolute top-0 -right-10 h-0.75 w-2.25 rotate-40 rounded-xs bg-ribbon"
      />
      <span
        aria-hidden="true"
        class="absolute top-13 -right-12.5 size-1.25 rounded-full bg-spark"
      />
      <img
        src="/brand/confetti-icon-128.png"
        alt=""
        width="64"
        height="64"
        class="size-16 rounded-2xl"
      >
      <div class="flex flex-col gap-1">
        <p class="text-[32px]/10 font-bold tracking-[-0.03em] text-highlighted">
          {{ $t('app.name') }}
        </p>
        <p class="text-[15px] text-muted">
          {{ $t('app.tagline') }}
        </p>
      </div>
    </div>

    <div class="flex w-full flex-col gap-5 rounded-2xl border border-default bg-elevated p-6">
      <nav
        v-if="mode && registration"
        :aria-label="$t('auth.switch')"
        class="flex gap-1 rounded-[10px] bg-accented p-1"
      >
        <NuxtLink
          v-for="tab in tabs"
          :key="tab.key"
          :to="{ path: tab.to, query: redirect }"
          class="grid h-8.5 flex-1 place-items-center rounded-lg text-[13px] font-medium text-muted no-underline aria-[current=page]:bg-elevated aria-[current=page]:text-highlighted aria-[current=page]:ring-1 aria-[current=page]:ring-default"
        >
          {{ $t(`auth.${tab.key}.tab`) }}
        </NuxtLink>
      </nav>
      <h1
        v-if="mode"
        class="sr-only"
      >
        {{ $t(`auth.${mode}.title`) }}
      </h1>
      <slot v-if="!mode" />
      <template v-else-if="mode === 'login' || registration">
        <slot />
        <OidcSignIn />
      </template>
      <template v-else>
        <p class="text-[15px] font-semibold text-highlighted">
          {{ $t('auth.register.closedTitle') }}
        </p>
        <p class="text-sm text-muted">
          {{ $t('auth.register.closed') }}
        </p>
      </template>
    </div>

    <p
      v-if="mode && (mode === 'register' || registration)"
      class="text-[13px] text-muted"
    >
      {{ $t(`auth.${mode}.switchPrompt`) }}
      <NuxtLink
        :to="{ path: `/${otherMode}`, query: redirect }"
        class="text-primary hover:text-highlighted"
      >
        {{ $t(`auth.${mode}.switchLink`) }}
      </NuxtLink>
    </p>
  </div>
</template>
