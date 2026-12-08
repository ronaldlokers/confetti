<script setup lang="ts">
import type { CardDetailResponse } from '#shared/contracts/card'

const props = defineProps<{ card: CardDetailResponse }>()
</script>

<template>
  <article
    class="mx-auto max-w-6xl"
    data-card-detail
  >
    <header class="space-y-2">
      <NuxtLink
        :to="`/cards/${props.card.key}`"
        class="inline-flex rounded text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      >
        {{ props.card.key }}
      </NuxtLink>
      <h1 class="text-2xl font-semibold text-balance lg:text-3xl">
        {{ props.card.title }}
      </h1>
    </header>

    <div class="mt-4 space-y-8 border-t border-default pt-4">
      <section
        class="min-w-0"
        aria-labelledby="card-description-heading"
      >
        <h2
          id="card-description-heading"
          class="mb-4 text-sm font-semibold text-muted"
        >
          {{ $t('cards.create.cardDescription') }}
        </h2>
        <CardDescription
          v-if="props.card.description"
          :markdown="props.card.description"
        />
        <p
          v-else
          class="text-muted"
        >
          {{ $t('cards.detail.emptyDescription') }}
        </p>
      </section>

      <aside
        class="border-t border-default pt-6"
        aria-labelledby="card-details-heading"
      >
        <h2
          id="card-details-heading"
          class="text-sm font-semibold text-muted"
        >
          {{ $t('cards.detail.details') }}
        </h2>

        <dl class="mt-5 space-y-5">
          <div>
            <dt class="text-xs text-muted">
              {{ $t('cards.detail.statusLabel') }}
            </dt>
            <dd class="mt-1">
              <UBadge
                color="primary"
                variant="soft"
              >
                {{ $t(`cards.detail.status.${props.card.status}`) }}
              </UBadge>
            </dd>
          </div>

          <div>
            <dt class="text-xs text-muted">
              {{ $t('cards.detail.backlogSectionLabel') }}
            </dt>
            <dd class="mt-1">
              <UBadge
                color="neutral"
                variant="outline"
              >
                {{ $t(`cards.detail.backlogSection.${props.card.backlogSection}`) }}
              </UBadge>
            </dd>
          </div>

          <div>
            <dt class="text-xs text-muted">
              {{ $t('cards.detail.projectLabel') }}
            </dt>
            <dd>
              <UButton
                :to="`/projects/${props.card.project.id}`"
                color="neutral"
                variant="link"
                class="px-0"
              >
                {{ props.card.project.name }}
              </UButton>
            </dd>
          </div>
        </dl>
      </aside>
    </div>
  </article>
</template>
