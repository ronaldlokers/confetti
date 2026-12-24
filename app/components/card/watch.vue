<script setup lang="ts">
import type { CardDetailResponse } from '#shared/contracts/card'
import { authClient } from '~~/lib/auth-client'
import { useProjectStore } from '~/stores/project'

// Watch or stop watching a card, for the signed-in person only. Viewers may too, so this ignores canEdit.
// `panel`: icon only, in the side panel header.
const props = defineProps<{ card: CardDetailResponse, panel?: boolean }>()
const { t } = useI18n()
const toast = useToast()
const store = useProjectStore()
const archivedProject = useArchivedProject()
const session = await authClient.useSession(useFetch)
const watching = computed(() => props.card.watchers.some(person => person.id === session.data.value?.user.id))
const label = computed(() => t(watching.value ? 'cards.watch.watching' : 'cards.watch.watch'))
const pending = ref(false)

// Not disabled while saving: that would drop keyboard focus from the button.
async function toggle() {
  if (pending.value) return
  pending.value = true
  try {
    await store.setWatching(props.card.key, !watching.value)
  } catch {
    toast.add({ title: t('cards.watch.saveError'), color: 'error' })
  } finally {
    pending.value = false
  }
}
</script>

<template>
  <button
    v-if="!card.archivedAt && !archivedProject"
    type="button"
    class="inline-flex cursor-pointer items-center rounded-lg text-highlighted focus-visible:outline-2 focus-visible:outline-primary aria-pressed:bg-tint"
    :class="panel
      ? 'size-7 flex-none justify-center hover:bg-accented'
      : 'h-11 gap-1.5 border border-default bg-elevated px-3 text-[13px] font-medium whitespace-nowrap hover:bg-accented aria-pressed:border-primary md:h-[34px]'"
    :aria-pressed="watching"
    :aria-label="panel ? label : undefined"
    :aria-busy="pending"
    aria-describedby="watch-hint"
    data-card-watch
    @click="toggle"
  >
    <UIcon
      name="i-tabler-eye"
      class="size-3.5"
      :class="watching ? 'text-primary' : 'text-dimmed'"
      aria-hidden="true"
    />
    <template v-if="!panel">
      {{ label }}
    </template>
  </button>
</template>
