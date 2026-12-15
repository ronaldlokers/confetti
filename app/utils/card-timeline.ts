import type { CommentResponse } from '#shared/contracts/comment'

export const TIMELINE_VIEWS = ['mixed', 'comments', 'activity'] as const
export type TimelineView = (typeof TIMELINE_VIEWS)[number]

export type TimelineItem
  = | { kind: 'activity', at: string, id: string, entry: ActivityEntry }
    | { kind: 'comment', at: string, id: string, comment: CommentResponse }

/** An unknown or missing `?timeline=` value falls back to the mixed view. */
export function timelineView(value: unknown): TimelineView {
  return TIMELINE_VIEWS.find(view => view === value) ?? 'mixed'
}

/** Activity entries and comments for one view, newest first; ties are ordered by id (descending) so the order is stable. */
export function mergeTimeline(entries: readonly ActivityEntry[], comments: readonly CommentResponse[], view: TimelineView): TimelineItem[] {
  return [
    ...view === 'comments' ? [] : entries.map(entry => ({ kind: 'activity' as const, at: entry.occurredAt, id: entry.id, entry })),
    ...view === 'activity' ? [] : comments.map(comment => ({ kind: 'comment' as const, at: comment.createdAt, id: comment.id, comment }))
  ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
}
