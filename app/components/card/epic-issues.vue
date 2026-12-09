<script setup lang="ts">
import type { CardSummaryResponse } from '#shared/contracts/card'

const props = defineProps<{ issues: CardSummaryResponse[] }>()
const issueLink = useContextualCardLink()
const completed = computed(() => props.issues.filter(issue => issue.status === 'done').length)
</script>

<template>
  <section
    class="space-y-3"
    aria-labelledby="epic-issues-heading"
  >
    <div class="flex flex-wrap items-baseline justify-between gap-2">
      <h2
        id="epic-issues-heading"
        class="text-sm font-semibold"
      >
        {{ $t('projects.epics.linkedIssues') }}
      </h2>
      <p class="text-sm text-muted">
        {{ $t('projects.epics.progress', { done: completed, total: issues.length }) }}
      </p>
    </div>
    <ul
      v-if="issues.length"
      class="divide-y divide-default rounded-lg border border-default"
    >
      <li
        v-for="issue in issues"
        :key="issue.id"
        class="flex items-center justify-between gap-2 px-3 py-2"
      >
        <NuxtLink
          :to="issueLink(issue.key)"
          class="min-w-0 rounded text-sm text-primary hover:underline focus-visible:outline-2 focus-visible:outline-primary"
        >
          <span class="font-mono text-xs">{{ issue.key }}</span> {{ issue.title }}
        </NuxtLink>
        <UBadge
          color="neutral"
          variant="soft"
          size="xs"
          class="shrink-0"
        >
          {{ $t(`cards.detail.status.${issue.status}`) }}
        </UBadge>
      </li>
    </ul>
    <p
      v-else
      class="text-sm text-muted"
    >
      {{ $t('projects.epics.noIssues') }}
    </p>
  </section>
</template>
