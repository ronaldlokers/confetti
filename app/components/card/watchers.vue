<script setup lang="ts">
import type { CardDetailResponse } from '#shared/contracts/card'
import { authClient } from '~~/lib/auth-client'

// Who watches the card and why, the signed-in person first, with the text that explains the Watch button.
const props = defineProps<{ card: CardDetailResponse, panel?: boolean }>()
const archivedProject = useArchivedProject()
const session = await authClient.useSession(useFetch)
const userId = computed(() => session.data.value?.user.id)
const me = computed(() => props.card.watchers.find(person => person.id === userId.value))
const watchers = computed(() => [...me.value ? [me.value] : [], ...props.card.watchers.filter(person => person !== me.value)])
</script>

<template>
  <section
    aria-labelledby="card-watchers-heading"
    class="flex flex-col gap-3"
    :class="!panel && 'rounded-xl border border-default bg-elevated p-4'"
    data-card-watchers
  >
    <h2
      id="card-watchers-heading"
      class="text-xs/[18px] font-semibold tracking-[0.06em] text-dimmed uppercase"
    >
      {{ $t('cards.watch.heading', { count: watchers.length }) }}
    </h2>
    <ul
      v-if="watchers.length"
      class="flex flex-col"
    >
      <li
        v-for="person in watchers"
        :key="person.id"
        class="flex min-h-8 items-center gap-2 text-[13px]"
        data-card-watcher
      >
        <CardAssigneeAvatar :person="person" />
        <span class="truncate">{{ person.name }}</span>
        <span
          v-if="person === me"
          class="text-dimmed"
        >{{ $t('cards.assignees.you') }}</span>
        <AgentBadge v-if="person.agent" />
        <span class="ms-auto text-xs whitespace-nowrap text-dimmed">{{ $t(`cards.watch.reason.${person.reason}`) }}</span>
      </li>
    </ul>
    <p
      v-if="!card.archivedAt && !archivedProject"
      id="watch-hint"
      class="text-[13px] text-muted"
    >
      {{ $t(`cards.watch.hint.${me?.reason ?? 'none'}`) }}
    </p>
    <p class="flex items-start gap-2 border-t border-default pt-3 text-xs text-dimmed">
      <UIcon
        name="i-tabler-info-circle"
        class="mt-px size-3.5 flex-none"
        aria-hidden="true"
      />
      {{ $t('cards.watch.automatic') }}
    </p>
  </section>
</template>
