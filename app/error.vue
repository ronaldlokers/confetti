<script setup lang="ts">
import type { NuxtError } from '#app'

const props = defineProps<{
  error: NuxtError
}>()

const { t } = useI18n()
const isNotFound = computed(() => props.error.statusCode === 404)
const title = computed(() => t(isNotFound.value
  ? 'errors.notFound.title'
  : 'errors.unexpected.title'))
const description = computed(() => t(isNotFound.value
  ? 'errors.notFound.description'
  : 'errors.unexpected.description'))

useSeoMeta({ title })
</script>

<template>
  <UApp class="relative isolate min-h-screen">
    <div
      v-if="isNotFound"
      class="pointer-events-none fixed inset-0 z-0 overflow-hidden"
      data-confetti
      aria-hidden="true"
    >
      <i
        v-for="strip in 10"
        :key="strip"
      />
    </div>

    <header
      v-if="isNotFound"
      class="relative z-10"
    >
      <UContainer class="grid h-14 grid-cols-[1fr_auto_1fr] items-center">
        <div class="col-start-2">
          <Navigation />
        </div>
      </UContainer>
    </header>

    <UMain class="relative z-10">
      <UContainer
        class="flex items-center justify-center py-16"
        :class="isNotFound ? 'min-h-[calc(100vh-3.5rem)]' : 'min-h-screen'"
      >
        <div class="max-w-lg text-center">
          <div
            v-if="isNotFound"
            class="mx-auto mb-10 w-80 max-w-full -rotate-2"
          >
            <UCard class="text-left shadow-lg">
              <div class="flex items-start justify-between gap-4">
                <p class="text-4xl font-semibold text-primary">
                  404
                </p>
                <UBadge
                  color="neutral"
                  variant="soft"
                >
                  {{ $t('errors.notFound.badge') }}
                </UBadge>
              </div>
              <p class="mt-6 font-semibold">
                {{ $t('errors.notFound.cardTitle') }}
              </p>
              <ul class="mt-4 space-y-3 text-sm">
                <li class="flex items-center gap-2 text-muted">
                  <UIcon
                    name="i-tabler-circle-check-filled"
                    class="size-5 text-success"
                  />
                  <span>{{ $t('errors.notFound.checkedBacklog') }}</span>
                </li>
                <li class="flex items-center gap-2 text-muted">
                  <UIcon
                    name="i-tabler-circle-check-filled"
                    class="size-5 text-success"
                  />
                  <span>{{ $t('errors.notFound.checkedBoard') }}</span>
                </li>
                <li class="flex items-center gap-2 font-medium">
                  <UIcon
                    name="i-tabler-circle-dashed"
                    class="size-5 text-primary"
                  />
                  <span>{{ $t('errors.notFound.foundPage') }}</span>
                </li>
              </ul>
            </UCard>
          </div>

          <div
            v-else
            class="mb-8 inline-flex items-center gap-3"
          >
            <img
              src="/brand/confetti-icon-128.png"
              alt=""
              width="48"
              height="48"
            >
            <span class="text-xl font-semibold">
              {{ $t('app.name') }}
            </span>
          </div>

          <p
            v-if="!isNotFound"
            class="text-7xl font-semibold text-primary"
          >
            {{ error.statusCode }}
          </p>
          <h1
            class="text-3xl font-semibold"
            :class="{ 'mt-4': !isNotFound }"
          >
            {{ title }}
          </h1>
          <p class="mt-3 text-muted">
            {{ description }}
          </p>
          <UButton
            class="mt-8"
            icon="i-tabler-arrow-left"
            href="/"
          >
            {{ $t('errors.returnToProjects') }}
          </UButton>
        </div>
      </UContainer>
    </UMain>
  </UApp>
</template>

<style scoped>
[data-confetti] i {
  position: absolute;
  top: -2rem;
  width: 0.4rem;
  height: 1.5rem;
  border-radius: 9999px;
  background: var(--ui-primary);
  opacity: 0.45;
  animation: fall 8s linear infinite;
}

[data-confetti] i:nth-child(2n) {
  background: var(--ui-success);
  animation-duration: 10s;
}

[data-confetti] i:nth-child(3n) {
  background: var(--ui-warning);
  animation-duration: 12s;
}

[data-confetti] i:nth-child(4n) {
  background: var(--ui-error);
}

[data-confetti] i:nth-child(4n + 1) {
  --drift-1: 2rem;
  --drift-2: -1rem;
  --drift-3: 3rem;
  --drift-4: -2rem;
}

[data-confetti] i:nth-child(4n + 2) {
  --drift-1: -3rem;
  --drift-2: 1.5rem;
  --drift-3: -1rem;
  --drift-4: 2.5rem;
}

[data-confetti] i:nth-child(4n + 3) {
  --drift-1: 1rem;
  --drift-2: 3.5rem;
  --drift-3: -2.5rem;
  --drift-4: 0.5rem;
}

[data-confetti] i:nth-child(4n) {
  --drift-1: -1rem;
  --drift-2: -3rem;
  --drift-3: 2rem;
  --drift-4: -2.5rem;
}

[data-confetti] i:nth-child(1) { left: 7%; animation-delay: -6s; }
[data-confetti] i:nth-child(2) { left: 17%; animation-delay: -2s; }
[data-confetti] i:nth-child(3) { left: 29%; animation-delay: -9s; }
[data-confetti] i:nth-child(4) { left: 41%; animation-delay: -4s; }
[data-confetti] i:nth-child(5) { left: 52%; animation-delay: -7s; }
[data-confetti] i:nth-child(6) { left: 63%; animation-delay: -1s; }
[data-confetti] i:nth-child(7) { left: 72%; animation-delay: -10s; }
[data-confetti] i:nth-child(8) { left: 81%; animation-delay: -5s; }
[data-confetti] i:nth-child(9) { left: 89%; animation-delay: -8s; }
[data-confetti] i:nth-child(10) { left: 96%; animation-delay: -3s; }

@keyframes fall {
  0% {
    transform: translate3d(0, 0, 0) rotate(0) scaleX(1);
  }

  18% {
    transform: translate3d(var(--drift-1), 18vh, 0) rotate(85deg) scaleX(0.25);
  }

  43% {
    transform: translate3d(var(--drift-2), 43vh, 0) rotate(235deg) scaleX(1);
  }

  68% {
    transform: translate3d(var(--drift-3), 68vh, 0) rotate(395deg) scaleX(0.4);
  }

  to {
    transform: translate3d(var(--drift-4), calc(100vh + 4rem), 0) rotate(620deg) scaleX(1);
  }
}

@media (prefers-reduced-motion: reduce) {
  [data-confetti] {
    display: none;
  }
}
</style>
