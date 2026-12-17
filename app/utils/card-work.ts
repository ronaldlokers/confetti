import type { CardDetailResponse } from '#shared/contracts/card'

/** A live issue that was started (not To Do, or a task done): deleting it offers Archive first. */
export function offersArchive(card: CardDetailResponse) {
  return card.type === 'issue' && !card.archivedAt
    && (card.status !== 'todo' || card.tasks.some(task => task.status === 'done'))
}
