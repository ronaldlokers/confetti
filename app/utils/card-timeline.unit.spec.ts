import { describe, expect, test } from 'vitest'

import type { CommentResponse } from '#shared/contracts/comment'
import { mergeTimeline, timelineView } from './card-timeline'
import type { ActivityEntry } from './card-activity'

const at = (minute: number) => new Date(Date.UTC(2026, 11, 1, 10, minute)).toISOString()
const entry = (id: string, minute: number): ActivityEntry =>
  ({ id, actor: 'Ada', occurredAt: at(minute), key: 'generic', icon: 'i-tabler-point', params: {}, tone: 'neutral' })
const comment = (id: string, minute: number, deleted = false): CommentResponse => ({
  id, author: { id: 'u1', name: 'Ada' }, body: deleted ? null : id, createdAt: at(minute), editedAt: null, deletedAt: deleted ? at(minute + 1) : null, reactions: []
})

const entries = [entry('e1', 1), entry('e3', 3)]
const comments = [comment('c2', 2), comment('c4', 4, true)]
const ids = (view: Parameters<typeof mergeTimeline>[2]) => mergeTimeline(entries, comments, view).map(item => item.id)

describe('mergeTimeline', () => {
  test('mixes both sources newest first, tombstones included', () => {
    expect(ids('mixed')).toEqual(['c4', 'e3', 'c2', 'e1'])
  })

  test('the comments view drops activity and the activity view drops comments', () => {
    expect(ids('comments')).toEqual(['c4', 'c2'])
    expect(ids('activity')).toEqual(['e3', 'e1'])
  })

  test('orders items at the same instant by id, whatever order they arrive in', () => {
    const tied = mergeTimeline([entry('b', 1)], [comment('c', 1), comment('a', 1)], 'mixed').map(item => item.id)
    expect(tied).toEqual(['c', 'b', 'a'])
    expect(mergeTimeline([entry('b', 1)], [comment('a', 1), comment('c', 1)], 'mixed').map(item => item.id)).toEqual(tied)
  })
})

describe('timelineView', () => {
  test('accepts the three views and falls back to mixed', () => {
    expect(['mixed', 'comments', 'activity', 'other', undefined, ['comments']].map(timelineView))
      .toEqual(['mixed', 'comments', 'activity', 'mixed', 'mixed', 'mixed'])
  })
})
