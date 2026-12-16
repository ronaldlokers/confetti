import { CARD_STATUSES, CARD_TYPES, type CardStatus, type CardType } from '#shared/constants/card'
import type { CardReference } from '#shared/contracts/card'

// Shared by every description and comment on the page, so their links resolve in one request. Client-only: the server
// renders card links as plain links, and the first client render matches that.
const references = reactive(new Map<string, CardReference | null>())
const queued = new Set<string>()

async function flush() {
  const keys = [...queued]
  queued.clear()
  // The API takes at most 50 keys per request.
  for (let start = 0; start < keys.length; start += 50) {
    const batch = keys.slice(start, start + 50)
    try {
      const found = await $fetch<CardReference[]>('/api/v1/card-references', { query: { key: batch } })
      for (const key of batch) references.set(key, found.find(card => card.key === key) ?? null)
    } catch {
      // Unresolved links stay plain links; the next mount asks again.
    }
  }
}

/** Card links' targets. `load` asks again each time, so a reopened page shows current titles and statuses. */
export function useCardReferences() {
  return {
    get: (key: string) => import.meta.client ? references.get(key) : undefined,
    load(keys: string[]) {
      if (keys.length === 0) return
      const idle = queued.size === 0
      for (const key of keys) queued.add(key)
      if (idle) queueMicrotask(flush)
    }
  }
}

/** The words a card link shows: type and status names, and the hover text of a card the reader cannot open. */
export function useCardLinkLabels() {
  const { t } = useI18n()
  return computed(() => ({
    type: Object.fromEntries(CARD_TYPES.map(type => [type, t(`cards.detail.type.${type}`)])) as Record<CardType, string>,
    status: Object.fromEntries(CARD_STATUSES.map(status => [status, t(`cards.detail.status.${status}`)])) as Record<CardStatus, string>,
    unavailable: t('cards.links.unavailable'),
    unavailableSuffix: t('cards.links.unavailableSuffix')
  }))
}
