import type { CardDetailResponse } from '#shared/contracts/card'

/** A live issue that was started (not To Do, or a task done): deleting it offers Archive first. */
export function offersArchive(card: CardDetailResponse) {
  return card.type === 'issue' && !card.archivedAt
    && (card.status !== 'todo' || card.tasks.some(task => task.status === 'done'))
}

/** The issues of an epic that are not done yet: archiving the epic asks for confirmation when there are any. */
export function openIssues(card: CardDetailResponse) {
  return card.type === 'epic' ? card.issues.filter(issue => issue.status !== 'done').length : 0
}
