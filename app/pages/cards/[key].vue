<script setup lang="ts">
import type { CardDetailResponse } from '#shared/contracts/card'

const route = useRoute()
const cardKey = String(route.params.key)
const { data: card, error } = await useFetch<CardDetailResponse>(
  `/api/v1/cards/${encodeURIComponent(cardKey)}`
)

if (error.value) {
  throw createError({
    statusCode: error.value.status === 404 ? 404 : 500,
    statusMessage: error.value.status === 404
      ? 'Card not found'
      : 'Unable to load card'
  })
}

if (!card.value) {
  throw createError({ statusCode: 404, statusMessage: 'Card not found' })
}

const currentCard = card.value

useSeoMeta({ title: `[${currentCard.key}] ${currentCard.title}` })
</script>

<template>
  <UContainer class="py-16">
    <UButton
      :to="`/projects/${currentCard.project.id}`"
      icon="i-tabler-arrow-left"
      color="neutral"
      variant="link"
      class="mb-4 px-0"
    >
      {{ $t('cards.detail.backToBacklog', { project: currentCard.project.name }) }}
    </UButton>

    <article class="mx-auto max-w-6xl">
      <header>
        <h1 class="flex items-center gap-3 text-3xl font-semibold text-balance">
          <UBadge
            color="primary"
            variant="soft"
            size="xl"
            class="shrink-0"
          >
            {{ currentCard.key }}
          </UBadge>
          <span>{{ currentCard.title }}</span>
        </h1>
      </header>

      <div class="mt-8 grid gap-10 border-t border-default pt-8 lg:grid-cols-[minmax(0,1fr)_16rem]">
        <div class="min-w-0">
          <CardDescription
            v-if="currentCard.description"
            :markdown="currentCard.description"
          />
          <p
            v-else
            class="text-muted"
          >
            {{ $t('cards.detail.emptyDescription') }}
          </p>
        </div>

        <aside aria-labelledby="card-details-heading">
          <UCard>
            <h2
              id="card-details-heading"
              class="font-semibold"
            >
              {{ $t('cards.detail.details') }}
            </h2>

            <dl class="mt-6 space-y-6">
              <div>
                <dt class="text-sm text-muted">
                  {{ $t('cards.detail.statusLabel') }}
                </dt>
                <dd class="mt-1">
                  <UBadge
                    color="primary"
                    variant="soft"
                  >
                    {{ $t(`cards.detail.status.${currentCard.status}`) }}
                  </UBadge>
                </dd>
              </div>

              <div>
                <dt class="text-sm text-muted">
                  {{ $t('cards.detail.backlogSectionLabel') }}
                </dt>
                <dd class="mt-1">
                  <UBadge
                    color="neutral"
                    variant="outline"
                  >
                    {{ $t(`cards.detail.backlogSection.${currentCard.backlogSection}`) }}
                  </UBadge>
                </dd>
              </div>

              <div>
                <dt class="text-sm text-muted">
                  {{ $t('cards.detail.projectLabel') }}
                </dt>
                <dd>
                  <UButton
                    :to="`/projects/${currentCard.project.id}`"
                    color="neutral"
                    variant="link"
                    class="px-0"
                  >
                    {{ currentCard.project.name }}
                  </UButton>
                </dd>
              </div>
            </dl>
          </UCard>
        </aside>
      </div>
    </article>
  </UContainer>
</template>
