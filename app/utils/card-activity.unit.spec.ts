import { describe, expect, test } from 'vitest'

import { buildActivity, type ActivityInput } from './card-activity'

const actor: { id: string, name: string, agent?: boolean, app?: boolean } = { id: 'u1', name: 'Ada' }
let n = 0
const at = (minute: number) => new Date(Date.UTC(2026, 11, 1, 10, minute)).toISOString()
// Newest first, like the API: callers list events in chronological order and `feed` reverses them.
function event(type: string, payload: unknown, minute = n, who = actor): ActivityInput {
  n += 1
  return { id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, version: 1, type, occurredAt: at(minute), actor: who, payload }
}
const feed = (...events: ActivityInput[]) => buildActivity(events.reverse(), 'issue')
const task = (action: string, key: string, extra: object = {}) =>
  event('card.subtask.changed', { key: 'CF-1', taskKey: key, taskId: '8f8e7f0e-0000-4000-8000-000000000001', title: `Title ${key}`, action, ...extra })
const lines = (entries: ReturnType<typeof buildActivity>) => entries.map(({ key, params, count }) => ({ key, params, count }))

describe('buildActivity', () => {
  test('orders chronologically and names the actor', () => {
    const entries = feed(
      event('card.updated', { key: 'CF-1', changes: { description: 'x' } }, 1),
      event('card.updated', { key: 'CF-1', changes: { title: 'Newer' } }, 2)
    )
    expect(entries.map(entry => entry.key)).toEqual(['descriptionChanged', 'titleChanged'])
    expect(entries[0]).toMatchObject({ actor: 'Ada', occurredAt: at(1) })
  })

  test('passes the agent mark of the actor on', () => {
    const [agent, person] = feed(
      event('card.updated', { key: 'CF-1', changes: { title: 'A' } }, 1, { ...actor, agent: true }),
      event('card.updated', { key: 'CF-1', changes: { title: 'B' } }, 2)
    )
    expect(agent!.agent).toBe(true)
    expect(person!.agent).toBeUndefined()
  })

  test('describes a pull request by its short name, with its address', () => {
    const url = 'https://acme.test/example/confetti/7'
    const change = (action: string) => event('card.pull_request.changed', { key: 'CF-1', action, repository: 'example/confetti', number: 7, title: 'T', url }, 1, { ...actor, app: true })
    const entries = feed(...['linked', 'opened', 'merged', 'closed', 'unlinked'].map(change))
    expect(entries.map(entry => entry.key)).toEqual(['pullRequestLinked', 'pullRequestOpened', 'pullRequestMerged', 'pullRequestClosed', 'pullRequestUnlinked'])
    expect(entries[0]).toMatchObject({ app: true, params: { pullRequest: 'confetti#7', url } })
  })

  test('describes card creation, with and without an epic type', () => {
    const created = { key: 'CF-1', title: 'T', description: null, backlogSection: 'inbox', status: 'todo', rank: 1 }
    expect(lines(feed(event('card.created', created)))).toEqual([{ key: 'created', params: { subject: 'issue', section: 'inbox' }, count: undefined }])
    expect(feed(event('card.created', { ...created, priority: 'urgent' }))[0]).toMatchObject({
      key: 'createdWithPriority', params: { toPriority: 'urgent' }
    })
    expect(feed(event('card.created', { ...created, dueDate: '2028-02-29', priority: 'high' })).map(line => line.key))
      .toEqual(['createdWithPriority', 'dueSet'])
    expect(feed(event('card.created', { ...created, type: 'epic' }))[0]?.key).toBe('createdEpic')
  })

  test('puts the status and estimate set at creation on the created line', () => {
    const created = { key: 'CF-1', title: 'T', description: null, backlogSection: 'inbox', rank: 1 }
    expect(feed(event('card.created', { ...created, status: 'in_progress', statusName: 'Building', statusSet: true, estimate: 3 }))).toMatchObject([
      { key: 'created', tone: 'progress', params: { createdStatus: 'in_progress', createdStatusName: 'Building', createdPoints: 3 } }
    ])
    expect(feed(event('card.created', { ...created, status: 'done', statusName: 'Shipped', statusSet: true })))
      .toMatchObject([{ key: 'created', tone: 'done' }])
    expect(lines(feed(event('card.created', { ...created, status: 'todo', statusName: 'To Do' })))[0]!.params).toEqual({ subject: 'issue', section: 'inbox' })
  })

  test('describes initial, changed and cleared estimates', () => {
    const created = { key: 'CF-1', title: 'T', description: null, backlogSection: 'inbox', status: 'todo', rank: 1 }
    const entries = feed(
      event('card.created', created),
      event('card.updated', { key: 'CF-1', previous: {}, changes: { estimate: 3 } }),
      event('card.updated', { key: 'CF-1', previous: { estimate: 3 }, changes: { estimate: 5 } }),
      event('card.updated', { key: 'CF-1', previous: { estimate: 5 }, changes: { estimate: null } })
    )
    expect(entries.slice(1)).toMatchObject([
      { key: 'estimateSet', params: { points: 3 } },
      { key: 'estimateChanged', params: { from: 3, points: 5 } },
      { key: 'estimateCleared', params: { points: 5 } }
    ])
  })

  test('shows a cleared task priority in the parent history', () => {
    const entries = feed(task('updated', 'CF-2', { previous: { priority: 'low' }, changes: { priority: null } }))
    expect(entries[0]).toMatchObject({
      key: 'taskPriorityChanged', params: { task: 'CF-2 Title CF-2', fromPriority: 'low', toPriority: 'none' }
    })
  })

  test('describes status changes, completion and reopening', () => {
    const update = (changes: object, previous?: object) => event('card.updated', { key: 'CF-1', changes, previous })
    expect(lines(feed(
      update({ status: 'in_progress' }, { status: 'todo' }),
      update({ status: 'done' }, { status: 'in_progress' }),
      update({ status: 'todo' }, { status: 'done' }),
      update({ status: 'in_progress' })
    )).map(({ key, params }) => [key, params.fromStatus, params.toStatus])).toEqual([
      ['statusMoved', 'todo', 'in_progress'],
      ['completed', undefined, undefined],
      ['reopened', undefined, undefined],
      ['statusSet', undefined, 'in_progress']
    ])
  })

  test('names the project statuses, and falls back to the category for old events', () => {
    const update = (changes: object, previous?: object) => event('card.updated', { key: 'CF-1', changes, previous })
    expect(lines(feed(
      update({ status: 'in_progress', statusName: 'Review' }, { status: 'todo', statusName: 'Backlog' }),
      update({ status: 'done', statusName: 'Shipped' }, { status: 'in_progress', statusName: 'Review' }),
      update({ status: 'todo', statusName: 'Backlog' }, { status: 'done', statusName: 'Shipped' }),
      update({ status: 'in_progress', statusName: 'Review' }),
      update({ status: 'in_progress' }, { status: 'todo' })
    )).map(({ key, params }) => [key, params.fromStatusName, params.toStatusName, params.toStatus])).toEqual([
      ['statusMoved', 'Backlog', 'Review', 'in_progress'],
      ['completedAs', undefined, 'Shipped', 'done'],
      ['reopenedAs', undefined, 'Backlog', 'todo'],
      ['statusSet', undefined, 'Review', 'in_progress'],
      ['statusMoved', undefined, undefined, 'in_progress']
    ])
  })

  test('splits one update into a line per changed field without dumping content', () => {
    const entries = feed(event('card.updated', { key: 'CF-1', changes: { title: 'New', description: 'SECRET body' } }))
    expect(entries.map(entry => entry.key)).toEqual(['titleChanged', 'descriptionChanged'])
    expect(new Set(entries.map(entry => entry.id)).size).toBe(2)
    expect(JSON.stringify(entries)).not.toContain('SECRET')
  })

  test('describes epic links, changes and removals', () => {
    const update = (changes: object, previous?: object) => event('card.updated', { key: 'CF-1', changes, previous })
    expect(lines(feed(
      update({ epicKey: 'CF-9' }, { epicKey: null }),
      update({ epicKey: 'CF-8' }, { epicKey: 'CF-9' }),
      update({ epicKey: null }, { epicKey: 'CF-8' }),
      update({ epicKey: null })
    )).map(({ key, params }) => [key, params.epic, params.from, params.to])).toEqual([
      ['epicLinked', 'CF-9', undefined, undefined],
      ['epicChanged', undefined, 'CF-9', 'CF-8'],
      ['epicUnlinked', 'CF-8', undefined, undefined],
      ['epicUnlinkedAny', undefined, undefined, undefined]
    ])
  })

  test('tells a section move from a reorder within the section', () => {
    const moved = (from: string, to: string) => event('card.moved', { key: 'CF-1', previousBacklogSection: from, backlogSection: to, previousRank: 1, rank: 2 })
    expect(lines(feed(moved('inbox', 'refined'), moved('ready', 'ready')))).toEqual([
      { key: 'movedSection', params: { subject: 'issue', section: 'refined' }, count: undefined },
      { key: 'reordered', params: { subject: 'issue' }, count: undefined }
    ])
  })

  test('describes task events by key and title', () => {
    expect(lines(feed(
      task('updated', 'CF-2', { changes: { status: 'done' }, previous: { status: 'todo' } }),
      task('updated', 'CF-2', { changes: { status: 'todo' }, previous: { status: 'done' } }),
      task('updated', 'CF-3', { changes: { title: 'Better' } }),
      task('updated', 'CF-3', { changes: { description: 'SECRET' } }),
      task('moved', 'CF-3', { previousPosition: 1, position: 2 }),
      task('deleted', 'CF-4')
    )).map(({ key, params }) => [key, params.task, params.title])).toEqual([
      ['taskCompleted', 'CF-2 Title CF-2', undefined],
      ['taskReopened', 'CF-2 Title CF-2', undefined],
      ['taskRenamed', 'CF-3', 'Better'],
      ['taskDescriptionChanged', 'CF-3 Title CF-3', undefined],
      ['taskReordered', 'CF-3 Title CF-3', undefined],
      ['taskDeleted', 'CF-4 Title CF-4', undefined]
    ])
  })

  test('groups consecutive task creations by one actor into a counted entry', () => {
    const entries = feed(task('created', 'CF-2', {}), task('created', 'CF-3'), task('created', 'CF-4'))
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({ key: 'taskCreated', count: 3, params: { count: 3 }, occurredAt: at(n - 1) })
  })

  test('groups consecutive completions and deletions but never across other events or actors', () => {
    const grace = { id: 'u2', name: 'Grace' }
    const done = (key: string, who = actor) => event('card.subtask.changed', { key: 'CF-1', taskKey: key, taskId: '8f8e7f0e-0000-4000-8000-000000000001', title: 'T', action: 'updated', changes: { status: 'done' } }, n, who)
    const entries = feed(
      done('CF-2'), done('CF-3'),
      event('card.updated', { key: 'CF-1', changes: { title: 'Between' } }),
      done('CF-4'), done('CF-5', grace),
      task('created', 'CF-6'), task('created', 'CF-7', {}), task('deleted', 'CF-8'), task('deleted', 'CF-9')
    )
    expect(entries.map(({ key, actor, count }) => [key, actor, count])).toEqual([
      ['taskCompleted', 'Ada', 2],
      ['titleChanged', 'Ada', undefined],
      ['taskCompleted', 'Ada', undefined],
      ['taskCompleted', 'Grace', undefined],
      ['taskCreated', 'Ada', 2],
      ['taskDeleted', 'Ada', 2]
    ])
  })

  test('card deletion reads as a sentence', () => {
    expect(feed(event('card.deleted', { key: 'CF-1', title: 'Gone' }))[0]?.key).toBe('deleted')
  })

  test('unknown types, unknown versions and malformed payloads fall back to a generic line, never the payload', () => {
    const entries = feed(
      event('card.exploded', { leak: 'SECRET-PAYLOAD' }),
      { ...event('card.updated', { key: 'CF-1', changes: { title: 'SECRET-TITLE' } }), version: 2 } as ActivityInput,
      event('card.updated', { key: 'CF-1', changes: { unheardOf: 'SECRET-FIELD' } }),
      event('card.updated', 'SECRET-STRING'),
      event('card.moved', undefined)
    )
    expect(entries.map(entry => entry.key)).toEqual(['generic', 'generic', 'generic', 'generic', 'generic'])
    expect(JSON.stringify(entries)).not.toContain('SECRET')
  })

  test('uses the subject of the card it is shown on', () => {
    expect(buildActivity([event('card.deleted', { key: 'CF-1', title: 'X' })], 'epic')[0]?.params.subject).toBe('epic')
  })

  test('tints the badge for moves into progress and to done, including completed tasks', () => {
    const update = (changes: object, previous?: object) => event('card.updated', { key: 'CF-1', changes, previous })
    expect(feed(
      update({ status: 'in_progress' }, { status: 'todo' }),
      update({ status: 'done' }, { status: 'in_progress' }),
      update({ status: 'todo' }, { status: 'done' }),
      update({ status: 'todo' }, { status: 'in_progress' }),
      task('updated', 'CF-2', { changes: { status: 'done' }, previous: { status: 'todo' } }),
      update({ description: 'x' })
    ).map(entry => entry.tone)).toEqual(['progress', 'done', 'neutral', 'neutral', 'done', 'neutral'])
  })

  test('describes set, changed and cleared custom field values with their field', () => {
    const fieldId = '8f8e7f0e-0000-4000-8000-0000000000f1'
    const field = (type: string, extra: object = {}) => ({ name: 'Offer', type, currency: null, rangeOf: null, archived: false, ...extra })
    const changed = (type: string, previous: unknown, value: unknown, extra: object = {}, options = {}) =>
      event('card.custom_field.changed', { key: 'CF-1', fieldId, field: field(type, extra), previous, value, options })
    expect(lines(feed(
      changed('currency', null, '55000.00', { currency: 'EUR' }),
      changed('currency', '55000.00', '62000.00', { currency: 'EUR', rangeOf: null, archived: true }),
      changed('checkbox', true, null)
    ))).toEqual([
      { key: 'customFieldSet', params: { subject: 'issue', field: 'Offer', fieldArchived: undefined, valueType: 'currency', currency: 'EUR', fromValue: undefined, toValue: '55000.00' }, count: undefined },
      { key: 'customFieldChanged', params: { subject: 'issue', field: 'Offer', fieldArchived: 'true', valueType: 'currency', currency: 'EUR', fromValue: '55000.00', toValue: '62000.00' }, count: undefined },
      { key: 'customFieldCleared', params: { subject: 'issue', field: 'Offer', fieldArchived: undefined, valueType: 'checkbox', currency: undefined, fromValue: 'true', toValue: undefined }, count: undefined }
    ])
  })

  test('names single-select options, and a deleted option as an empty value', () => {
    const changed = event('card.custom_field.changed', {
      key: 'CF-1',
      fieldId: '8f8e7f0e-0000-4000-8000-0000000000f2',
      field: { name: 'Stage', type: 'single_select', currency: null, rangeOf: null, archived: false },
      previous: '8f8e7f0e-0000-4000-8000-0000000000a1',
      value: '8f8e7f0e-0000-4000-8000-0000000000a2',
      options: { '8f8e7f0e-0000-4000-8000-0000000000a2': 'Interview' }
    })
    expect(feed(changed)[0]).toMatchObject({ key: 'customFieldChanged', icon: 'i-tabler-pencil', params: { field: 'Stage', fromValue: '', toValue: 'Interview' } })
  })

  describe('assignees', () => {
    const person = (id: string, name: string, agent = false) => ({ id, name, agent })
    const assignee = (type: 'added' | 'removed', who: ReturnType<typeof person>, minute: number, by = actor) =>
      event(`card.assignee.${type}`, { key: 'CF-1', userId: who.id, assignee: who }, minute, by)
    const people = (entries: ReturnType<typeof buildActivity>) => entries.map(({ key, icon, people }) => ({ key, icon, people }))
    const sanne = person('u2', 'Sanne')
    const claude = person('u3', 'Claude', true)

    test('says who was assigned or unassigned, themselves for the actor, and marks agents', () => {
      expect(people([
        ...feed(assignee('added', sanne, 1)),
        ...feed(assignee('removed', person('u1', 'Ada'), 2)),
        ...feed(assignee('added', claude, 3, { ...claude }))
      ])).toEqual([
        { key: 'assigned', icon: 'i-tabler-user-plus', people: [{ name: 'Sanne', agent: false, self: false }] },
        { key: 'unassigned', icon: 'i-tabler-user-minus', people: [{ name: 'Ada', agent: false, self: true }] },
        { key: 'assigned', icon: 'i-tabler-user-plus', people: [{ name: 'Claude', agent: true, self: true }] }
      ])
    })

    test('one save by one actor is one line per direction, themselves first', () => {
      const entries = feed(
        assignee('added', sanne, 1),
        assignee('removed', claude, 1),
        assignee('added', person('u1', 'Ada'), 1),
        assignee('added', claude, 2),
        assignee('added', sanne, 2, { id: 'u9', name: 'Bo' })
      )
      // Ada's three lines merge into one; the singles stay readable behind it.
      expect(entries.map(({ key, actor, count }) => [key, actor, count])).toEqual([
        ['assigneesChanged', 'Ada', 3],
        ['assigned', 'Bo', undefined]
      ])
      expect([...entries[0]!.changes!, entries[1]!].map(({ key, actor, people }) => [key, actor, people?.map(who => who.self ? 'self' : who.name)])).toEqual([
        ['assigned', 'Ada', ['self', 'Sanne']],
        ['unassigned', 'Ada', ['Claude']],
        ['assigned', 'Ada', ['Claude']],
        ['assigned', 'Bo', ['Sanne']]
      ])
    })

    test('only consecutive assignment changes of one person merge', () => {
      const entries = feed(
        assignee('added', sanne, 1),
        assignee('removed', sanne, 2),
        event('card.archived', { key: 'CF-1' }, 3),
        assignee('added', sanne, 4),
        assignee('added', claude, 5, { id: 'u9', name: 'Bo' }),
        assignee('removed', claude, 6)
      )
      expect(entries.map(entry => entry.key)).toEqual(['assigneesChanged', 'archived', 'assigned', 'assigned', 'unassigned'])
      expect(entries[0]!.occurredAt).toBe(entries[0]!.changes![1]!.occurredAt)
    })

    test('an event without the assignee falls back to a generic line', () => {
      expect(feed(event('card.assignee.added', { key: 'CF-1', userId: 'u2' }))[0]?.key).toBe('generic')
    })
  })
})
