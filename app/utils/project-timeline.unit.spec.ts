import { describe, expect, test } from 'vitest'

import { buildProjectTimeline, type TimelineInput } from './project-timeline'

const ada: { id: string, name: string, agent?: boolean } = { id: 'u1', name: 'Ada' }
const bob = { id: 'u2', name: 'Bob' }
let n = 0

type Card = TimelineInput['card']
const cardOf = (key: string, title = `Title ${key}`, type = 'issue'): Card => ({ key, title, type })

function event(type: string, payload: unknown, at: string, card: Card = null, actor = ada): TimelineInput {
  n += 1
  return { id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, version: 1, type, occurredAt: at, actor, payload, card }
}
const created = (key: string, at: string, actor = ada, type?: 'epic') => event(
  'card.created',
  { key, title: `Title ${key}`, description: null, backlogSection: 'inbox', status: 'todo', rank: 1, type },
  at,
  cardOf(key, undefined, type ?? 'issue'),
  actor
)
const update = (key: string, changes: object, at: string, previous?: object, card: Card = cardOf(key)) =>
  event('card.updated', { key, changes, previous }, at, card)
// The API lists newest first.
const build = (events: TimelineInput[], zone?: string) => buildProjectTimeline([...events].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt)), zone)
const entriesOf = (events: TimelineInput[], zone?: string) => build(events, zone).days.flatMap(day => day.entries)

describe('buildProjectTimeline', () => {
  test('section events become their own lines, never merged and without a card subject', () => {
    const key = 'f2b0ff2a-a8a4-4b8b-8f43-58e4a5b8d7a1'
    const entries = entriesOf([
      event('section.created', { key, name: 'Sprint 13' }, '2026-12-09T10:00:00Z'),
      event('section.created', { key: 'b', name: 'Sprint 14' }, '2026-12-09T10:01:00Z'),
      event('section.renamed', { key: 'inbox', name: 'Triage', previousName: 'Inbox' }, '2026-12-09T10:02:00Z'),
      event('section.moved', { key, name: 'Sprint 13', previousPosition: 3, position: 0 }, '2026-12-09T10:03:00Z')
    ])
    // Newest first, as the timeline shows them.
    expect(entries.map(entry => [entry.keypath, entry.params, entry.subjects, entry.count])).toEqual([
      ['projects.timeline.sectionMoved', { name: 'Sprint 13' }, [], 1],
      ['projects.timeline.sectionRenamed', { name: 'Triage', previousName: 'Inbox' }, [], 1],
      ['projects.timeline.sectionCreated', { name: 'Sprint 14' }, [], 1],
      ['projects.timeline.sectionCreated', { name: 'Sprint 13' }, [], 1]
    ])
  })

  test('choosing the section that feeds the board names the new section', () => {
    const entries = entriesOf([
      event('project.board_section_changed', { previousKey: 'ready', previousName: 'Ready', key: 'b', name: 'Sprint 13' }, '2026-12-09T10:00:00Z')
    ])
    expect(entries.map(entry => [entry.keypath, entry.params, entry.subjects, entry.count])).toEqual([
      ['projects.timeline.boardSectionChanged', { name: 'Sprint 13' }, [], 1]
    ])
  })

  test('switching the way of working, adding a sprint and changing a type each get their own line', () => {
    const entries = entriesOf([
      event('project.mode_changed', { previousMode: 'kanban', mode: 'sprints' }, '2026-12-09T10:00:00Z'),
      event('section.created', { key: 'a', name: 'Sprint 1', type: 'sprint' }, '2026-12-09T10:01:00Z'),
      event('section.type_changed', { key: 'b', name: 'Refined', previousType: 'list', type: 'sprint' }, '2026-12-09T10:02:00Z'),
      event('section.type_changed', { key: 'b', name: 'Refined', previousType: 'sprint', type: 'list' }, '2026-12-09T10:03:00Z'),
      event('project.mode_changed', { previousMode: 'sprints', mode: 'kanban' }, '2026-12-09T10:04:00Z')
    ])
    // Newest first.
    expect(entries.map(entry => [entry.keypath, entry.params])).toEqual([
      ['projects.timeline.modeKanban', {}],
      ['projects.timeline.sectionTypeList', { name: 'Refined' }],
      ['projects.timeline.sectionTypeSprint', { name: 'Refined' }],
      ['projects.timeline.sprintCreated', { name: 'Sprint 1' }],
      ['projects.timeline.modeSprints', {}]
    ])
  })

  test('renaming the project names both names and is never merged', () => {
    const entries = entriesOf([
      event('project.renamed', { previousName: 'Confetti', name: 'Sprinkles' }, '2026-12-09T10:00:00Z'),
      event('project.renamed', { previousName: 'Sprinkles', name: 'Party' }, '2026-12-09T10:01:00Z')
    ])
    expect(entries.map(entry => [entry.keypath, entry.params])).toEqual([
      ['projects.timeline.renamed', { previousName: 'Sprinkles', name: 'Party' }],
      ['projects.timeline.renamed', { previousName: 'Confetti', name: 'Sprinkles' }]
    ])
  })

  test('a deleted section names where its cards went, or just the section when it was empty', () => {
    const entries = entriesOf([
      event('section.deleted', { key: 'a', name: 'Sprint 13', destinationKey: 'inbox', destinationName: 'Inbox', movedCards: 4 }, '2026-12-09T10:00:00Z'),
      event('section.deleted', { key: 'b', name: 'Empty', movedCards: 0 }, '2026-12-09T10:01:00Z')
    ])
    expect(entries.map(entry => [entry.keypath, entry.params])).toEqual([
      ['projects.timeline.sectionDeleted', { name: 'Empty' }],
      ['projects.timeline.sectionDeletedMoved', { name: 'Sprint 13', destination: 'Inbox' }]
    ])
  })

  test('uses the card activity sentences with the card as subject, linked to its page', () => {
    const [entry] = entriesOf([update('CF-12', { status: 'done' }, '2026-12-09T10:00:00Z', { status: 'in_progress' })])
    expect(entry).toMatchObject({
      keypath: 'cards.activity.completed',
      tone: 'done',
      subjects: [{ key: 'CF-12', label: 'CF-12 Title CF-12', href: '/cards/CF-12' }],
      count: 1
    })
    const [moved] = entriesOf([update('CF-12', { status: 'in_progress' }, '2026-12-09T10:00:00Z', { status: 'todo' })])
    expect(moved).toMatchObject({ keypath: 'cards.activity.statusMoved', params: { fromStatus: 'todo', toStatus: 'in_progress' } })
  })

  test('maps creation of an epic and a task line', () => {
    expect(entriesOf([created('CF-60', '2026-12-09T10:00:00Z', ada, 'epic')])[0]?.keypath).toBe('cards.activity.createdEpic')
    const [task] = entriesOf([event('card.subtask.changed', { key: 'CF-1', taskKey: 'CF-3', taskId: '8f8e7f0e-0000-4000-8000-000000000001', title: 'T', action: 'created' }, '2026-12-09T10:00:00Z', cardOf('CF-1'))])
    expect(task).toMatchObject({ keypath: 'cards.activity.taskCreated', params: { task: 'CF-3 T' }, subjects: [] })
  })

  test('a deleted card gets no link, falling back to the key and title in the event', () => {
    const gone = event('card.deleted', { key: 'CF-9', title: 'Old' }, '2026-12-09T10:00:00Z', null)
    expect(entriesOf([gone])[0]?.subjects).toEqual([{ key: 'CF-9', label: 'CF-9 Old', href: undefined }])
    const moved = event('card.moved', { key: 'CF-9', previousBacklogSection: 'inbox', backlogSection: 'ready', previousRank: 1, rank: 2 }, '2026-12-09T10:00:00Z', null)
    expect(entriesOf([moved])[0]?.subjects).toEqual([{ key: 'CF-9', label: 'CF-9', href: undefined }])
  })

  test('a deleted issue or epic (event version 2) reads as a deletion of a plain-text card', () => {
    const gone = { ...event('card.deleted', { key: 'CF-9', title: 'Old', type: 'epic', unlinkedIssueKeys: ['CF-2'] }, '2026-12-09T10:00:00Z', null), version: 2 }
    expect(entriesOf([gone])[0]).toMatchObject({
      keypath: 'cards.activity.deleted',
      subjects: [{ key: 'CF-9', label: 'CF-9 Old' }]
    })
  })

  test('an event about a card that is gone and says nothing about it has an empty subject, shown as "a card that no longer exists"', () => {
    const [entry] = entriesOf([event('card.moved', { oops: true }, '2026-12-09T10:00:00Z', null)])
    expect(entry?.subjects).toEqual([{ key: undefined, label: undefined }])
  })

  test('an issue whose epic was deleted keeps its epic lines as plain text', () => {
    const [entry] = entriesOf([update('CF-4', { epicKey: null }, '2026-12-09T10:00:00Z', { epicKey: 'CF-9' })])
    expect(entry).toMatchObject({ keypath: 'cards.activity.epicUnlinked', params: { epic: 'CF-9' } })
  })

  test('an unknown event gets the generic line and never shows its payload', () => {
    const unknown = event('card.exploded', { key: 'CF-1', secret: 'SECRET-PAYLOAD' }, '2026-12-09T10:00:00Z', null)
    const [entry] = entriesOf([unknown])
    expect(entry).toMatchObject({ keypath: 'cards.activity.generic' })
    expect(JSON.stringify(entry)).not.toContain('SECRET-PAYLOAD')
  })

  test('passes the agent mark of the actor on to the start of the project', () => {
    const start = event('project.created', { name: 'Confetti', prefix: 'CF' }, '2026-12-01T09:00:00Z', null, { ...ada, agent: true })
    expect(build([start]).start!.agent).toBe(true)
  })

  test('takes the project creation out of the days as the start of the project', () => {
    const start = event('project.created', { name: 'Confetti', prefix: 'CF' }, '2026-12-01T09:00:00Z')
    const timeline = build([created('CF-1', '2026-12-02T09:00:00Z'), start])
    expect(timeline.start).toMatchObject({ actor: 'Ada', name: 'Confetti', prefix: 'CF', occurredAt: '2026-12-01T09:00:00Z' })
    expect(timeline.days.flatMap(day => day.entries)).toHaveLength(1)
  })

  test('groups by the calendar day in the given zone, across a UTC midnight', () => {
    const late = created('CF-1', '2026-12-10T23:30:00Z') // 15:30 Dec 10 in Los Angeles, Dec 10 in UTC
    const early = created('CF-2', '2026-12-11T03:00:00Z') // 19:00 Dec 10 in Los Angeles, Dec 11 in UTC
    expect(build([late, early], 'America/Los_Angeles').days.map(day => day.key)).toEqual(['2026-12-10'])
    expect(build([late, early], 'UTC').days.map(day => day.key)).toEqual(['2026-12-11', '2026-12-10'])
  })

  describe('merging', () => {
    const merged = (events: TimelineInput[], zone?: string) => entriesOf(events, zone).map(entry => ({ keypath: entry.keypath, labels: entry.subjects.map(subject => subject.label), count: entry.count }))

    test('merges the same kind by the same actor within the window, oldest card first', () => {
      const result = entriesOf([
        created('CF-60', '2026-12-09T11:00:00Z', ada, 'epic'),
        created('CF-61', '2026-12-09T11:05:00Z', ada, 'epic'),
        created('CF-62', '2026-12-09T11:14:00Z', ada, 'epic')
      ])
      expect(result).toHaveLength(1)
      expect(result[0]).toMatchObject({
        keypath: 'projects.timeline.merged.createdEpic',
        count: 3,
        occurredAt: '2026-12-09T11:14:00Z',
        subjects: [{ label: 'CF-60 Title CF-60' }, { label: 'CF-61 Title CF-61' }, { label: 'CF-62 Title CF-62' }]
      })
    })

    test('does not merge across the window, actors, kinds or days', () => {
      expect(merged([created('CF-1', '2026-12-09T11:00:00Z'), created('CF-2', '2026-12-09T11:10:01Z')])).toHaveLength(2)
      expect(merged([created('CF-1', '2026-12-09T11:00:00Z'), created('CF-2', '2026-12-09T11:01:00Z', bob)])).toHaveLength(2)
      expect(merged([created('CF-1', '2026-12-09T11:00:00Z', ada, 'epic'), created('CF-2', '2026-12-09T11:01:00Z')])).toHaveLength(2)
      expect(merged([created('CF-1', '2026-12-09T23:58:00Z'), created('CF-2', '2026-12-10T00:03:00Z')])).toHaveLength(2)
      // Same instants merge in a zone where they share a day.
      expect(merged([created('CF-1', '2026-12-09T23:58:00Z'), created('CF-2', '2026-12-10T00:03:00Z')], 'Pacific/Auckland')).toHaveLength(1)
    })

    test('does not merge across an unrelated event in between, nor kinds that carry their own details', () => {
      expect(merged([
        created('CF-1', '2026-12-09T11:00:00Z'),
        update('CF-9', { title: 'New' }, '2026-12-09T11:02:00Z'),
        created('CF-2', '2026-12-09T11:04:00Z')
      ])).toHaveLength(3)
      expect(merged([update('CF-1', { title: 'A' }, '2026-12-09T11:00:00Z'), update('CF-2', { title: 'B' }, '2026-12-09T11:01:00Z')])).toHaveLength(2)
    })

    test('a card created with a status keeps its own line, estimates alone still merge', () => {
      const withExtras = (key: string, at: string, extras: object) => event('card.created', { key, title: key, description: null, backlogSection: 'inbox', status: 'todo', rank: 1, ...extras }, at, cardOf(key))
      expect(merged([withExtras('CF-1', '2026-12-09T11:00:00Z', { estimate: 3 }), withExtras('CF-2', '2026-12-09T11:01:00Z', { estimate: 5 })])).toHaveLength(1)
      const ready = { statusName: 'Ready', statusSet: true }
      expect(merged([withExtras('CF-1', '2026-12-09T11:00:00Z', ready), withExtras('CF-2', '2026-12-09T11:01:00Z', ready)])).toHaveLength(2)
    })

    test('assignee changes merge per save and card, the actor first', () => {
      const assignee = (type: 'added' | 'removed', key: string, person: { id: string, name: string }, at: string) =>
        event(`card.assignee.${type}`, { key, userId: person.id, assignee: { agent: false, ...person } }, at, cardOf(key))
      const save = '2026-12-09T11:00:00.000Z'
      const entries = entriesOf([
        assignee('added', 'CF-1', bob, save),
        assignee('removed', 'CF-1', { id: 'u3', name: 'Cyd' }, save),
        assignee('added', 'CF-1', ada, save),
        assignee('added', 'CF-2', bob, save),
        assignee('removed', 'CF-2', bob, '2026-12-09T11:01:00.000Z')
      ])
      expect(entries.map(entry => [entry.keypath, entry.subjects[0]?.key, entry.people?.map(person => person.self ? 'self' : person.name)])).toEqual([
        ['projects.timeline.unassigned', 'CF-2', ['Bob']],
        ['projects.timeline.unassigned', 'CF-1', ['Cyd']],
        ['projects.timeline.assigned', 'CF-1', ['self', 'Bob']],
        ['projects.timeline.assigned', 'CF-2', ['Bob']]
      ])
    })

    test('several events on one card stay a single line', () => {
      const [entry] = entriesOf([update('CF-1', { description: 'a' }, '2026-12-09T11:00:00Z'), update('CF-1', { description: 'b' }, '2026-12-09T11:01:00Z')])
      expect(entry).toMatchObject({ keypath: 'cards.activity.descriptionChanged', count: 1 })
    })
  })
})
