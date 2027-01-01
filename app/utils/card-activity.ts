import type { CardStatus } from '#shared/constants/card'
import { cardTimelineEventSchema, type PullRequestAction } from '#shared/contracts/card-timeline'

export type ActivitySubject = 'issue' | 'epic' | 'task'

/** A readable activity line: an i18n key under `cards.activity` plus raw params the view translates. */
export type ActivityEntry = {
  id: string
  actor: string
  /** The actor is an AI agent. */
  agent?: boolean
  /** The actor is a connected service. */
  app?: boolean
  occurredAt: string
  icon: string
  /** Badge tint: a move into progress, a move to done (or a completed task), or neither. */
  tone: 'progress' | 'done' | 'neutral'
  key: string
  /** Enum-like params (`subject`, `section`, `fromStatus`, `toStatus`) hold raw codes; the rest are display text. */
  params: Record<string, string | number | undefined>
  count?: number
  /** Who was assigned or unassigned; `self` is the actor. */
  people?: ActivityPerson[]
  /** The single lines behind a merged run of assignment changes, oldest first. */
  changes?: ActivityEntry[]
}

export type ActivityPerson = { name: string, agent: boolean, self: boolean }

/** The shape the API sends; `type` stays a plain string so unknown events still reach the fallback. */
export type ActivityInput = {
  id: string
  type: string
  version?: number
  occurredAt: string
  actor: { id: string, name: string, agent?: boolean, app?: boolean }
  payload?: unknown
}

export type Draft = Omit<ActivityEntry, 'id' | 'actor' | 'occurredAt' | 'tone'> & { group?: string, tone?: ActivityEntry['tone'] }

const generic: Draft = { key: 'generic', icon: 'i-tabler-point', params: {} }

const pullRequestLines = {
  linked: { key: 'pullRequestLinked', icon: 'i-tabler-git-pull-request' },
  unlinked: { key: 'pullRequestUnlinked', icon: 'i-tabler-unlink' },
  opened: { key: 'pullRequestOpened', icon: 'i-tabler-git-pull-request' },
  merged: { key: 'pullRequestMerged', icon: 'i-tabler-git-merge' },
  closed: { key: 'pullRequestClosed', icon: 'i-tabler-git-pull-request-closed' }
} satisfies Record<PullRequestAction, Pick<Draft, 'key' | 'icon'>>

const reminderLines = {
  added: { key: 'reminderAdded', icon: 'i-tabler-bell-plus' },
  edited: { key: 'reminderEdited', icon: 'i-tabler-bell' },
  snoozed: { key: 'reminderSnoozed', icon: 'i-tabler-bell-z' },
  completed: { key: 'reminderCompleted', icon: 'i-tabler-bell-check' },
  deleted: { key: 'reminderDeleted', icon: 'i-tabler-bell-x' }
}

type StatusEnd = { status?: CardStatus, statusName?: string }

// The project's own status name travels beside the category; events from before statuses have only the category.
function statusLine(from: StatusEnd | undefined, to: { status: CardStatus, statusName?: string }, done: string, reopened: string, moved: string, set: string, params: Draft['params']): Draft {
  const toName = { toStatus: to.status, toStatusName: to.statusName }
  // Issues and epics name the status on completed/reopened too; tasks stay grouped as "completed N tasks".
  const named = to.statusName !== undefined && !done.startsWith('task')
  if (to.status === 'done') return { key: named ? `${done}As` : done, icon: 'i-tabler-circle-check', params: named ? { ...params, ...toName } : params, tone: 'done', ...(done === 'taskCompleted' ? { group: done } : {}) }
  if (from?.status === 'done') return { key: named ? `${reopened}As` : reopened, icon: 'i-tabler-rotate-2', params: named ? { ...params, ...toName } : params }
  const tone = to.status === 'in_progress' ? 'progress' : 'neutral'
  if (from?.status) return { key: moved, icon: 'i-tabler-arrow-right', params: { ...params, fromStatus: from.status, fromStatusName: from.statusName, ...toName }, tone }
  return { key: set, icon: 'i-tabler-arrow-right', params: { ...params, ...toName }, tone }
}

export function draftsFor(event: ActivityInput, subject: ActivitySubject): Draft[] {
  const parsed = cardTimelineEventSchema.safeParse(event)
  if (!parsed.success) return [generic]
  const entry = parsed.data

  if (entry.type === 'card.created') {
    const { priority, backlogSection: section, dueDate, type, status, statusName, statusSet } = entry.payload
    // What was set at creation reads on the created line itself; the view appends it.
    const extras = {
      ...(statusSet ? { createdStatus: status, createdStatusName: statusName } : {}),
      ...(entry.payload.estimate ? { createdPoints: entry.payload.estimate } : {})
    }
    const created = priority
      ? { key: 'createdWithPriority', params: { subject, section, toPriority: priority, ...extras } }
      : type === 'epic'
        ? { key: 'createdEpic', params: { subject, ...extras } }
        : { key: 'created', params: { subject, section, ...extras } }
    const tone = !statusSet ? undefined : status === 'done' ? 'done' as const : status === 'in_progress' ? 'progress' as const : undefined
    const drafts: Draft[] = [{ ...created, icon: 'i-tabler-plus', tone }]
    if (dueDate) drafts.push({ key: 'dueSet', icon: 'i-tabler-calendar', params: { subject, toDate: dueDate } })
    return drafts
  }

  if (entry.type === 'card.moved') {
    return entry.payload.previousBacklogSection === entry.payload.backlogSection
      ? [{ key: 'reordered', icon: 'i-tabler-arrows-sort', params: { subject } }]
      : [{ key: 'movedSection', icon: 'i-tabler-arrow-right', params: { subject, section: entry.payload.backlogSection } }]
  }

  if (entry.type === 'card.link.changed') {
    const { otherKey, title, relationship, removed } = entry.payload
    return [{ key: removed ? 'unlinked' : 'linked', icon: removed ? 'i-tabler-unlink' : 'i-tabler-link', params: { otherKey, title, relationship } }]
  }
  if (entry.type === 'card.attachment.changed') {
    const { action, name } = entry.payload
    return [{ key: action === 'added' ? 'attached' : 'attachmentDeleted', icon: action === 'added' ? 'i-tabler-paperclip' : 'i-tabler-trash', params: { file: name } }]
  }
  if (entry.type === 'card.pull_request.changed') {
    const { action, repository, number, url } = entry.payload
    return [{ ...pullRequestLines[action], params: { pullRequest: `${repository.split('/').at(-1)}#${number}`, url } }]
  }
  if (entry.type === 'card.reminder.changed') {
    const { action, at, note } = entry.payload
    return [{ ...reminderLines[action], params: { reminderAt: at ?? '', note: note ?? undefined } }]
  }
  if (entry.type === 'card.custom_field.changed') {
    const { field, previous, value, options } = entry.payload
    // Raw values: the view formats them by valueType. A deleted option becomes '' (option names are never blank).
    const raw = (item: typeof value) => item === null ? undefined : field.type === 'single_select' ? options[String(item)] ?? '' : typeof item === 'object' ? JSON.stringify(item) : String(item)
    const params = { field: field.name, fieldArchived: field.archived ? 'true' : undefined, valueType: field.type, rangeOf: field.rangeOf ?? undefined, currency: field.currency ?? undefined, fromValue: raw(previous), toValue: raw(value) }
    if (value === null) return [{ key: 'customFieldCleared', icon: 'i-tabler-x', params }]
    if (previous === null) return [{ key: 'customFieldSet', icon: 'i-tabler-plus', params }]
    return [{ key: 'customFieldChanged', icon: 'i-tabler-pencil', params }]
  }
  if (entry.type === 'card.assignee.added' || entry.type === 'card.assignee.removed') {
    const { assignee } = entry.payload
    const added = entry.type === 'card.assignee.added'
    return [{
      key: added ? 'assigned' : 'unassigned',
      icon: added ? 'i-tabler-user-plus' : 'i-tabler-user-minus',
      params: {},
      people: [{ name: assignee.name, agent: assignee.agent, self: assignee.id === entry.actor.id }]
    }]
  }
  if (entry.type === 'card.deleted') return [{ key: 'deleted', icon: 'i-tabler-trash', params: { subject } }]
  if (entry.type === 'card.archived') return [{ key: 'archived', icon: 'i-tabler-archive', params: { subject } }]
  if (entry.type === 'card.restored') return [{ key: 'restored', icon: 'i-tabler-restore', params: { subject } }]

  if (entry.type === 'card.updated') {
    const { changes, previous } = entry.payload
    const drafts: Draft[] = []
    if (changes.cardTypeName !== undefined) {
      drafts.push({ key: 'typeChanged', icon: 'i-tabler-replace', params: { subject, fromType: previous?.cardTypeName, toType: changes.cardTypeName } })
    }
    if (changes.parentKey !== undefined) {
      const to = changes.parentKey
      drafts.push({ key: to ? 'parentSet' : 'parentRemoved', icon: 'i-tabler-subtask', params: { subject, parent: to ?? previous?.parentKey ?? '' } })
    }
    if (changes.estimate !== undefined) {
      const from = previous?.estimate ?? undefined
      const points = changes.estimate ?? undefined
      drafts.push({ key: points ? (from ? 'estimateChanged' : 'estimateSet') : 'estimateCleared', icon: 'i-tabler-pencil', params: { subject, from, points: points ?? from } })
    }
    if (changes.dueDate !== undefined) {
      drafts.push({ key: 'dueChanged', icon: 'i-tabler-calendar', params: { subject, fromDate: previous?.dueDate ?? 'none', toDate: changes.dueDate ?? 'none' } })
    }
    if (changes.priority !== undefined) {
      drafts.push({ key: 'priorityChanged', icon: 'i-tabler-pencil', params: { subject, fromPriority: previous?.priority ?? 'none', toPriority: changes.priority ?? 'none' } })
    }
    if (changes.issueKind !== undefined) {
      drafts.push({ key: 'kindChanged', icon: 'i-tabler-pencil', params: { subject, fromKind: previous?.issueKind ?? 'unspecified', toKind: changes.issueKind ?? 'unspecified' } })
    }
    if (changes.title !== undefined) drafts.push({ key: 'titleChanged', icon: 'i-tabler-pencil', params: { subject, title: changes.title } })
    if (changes.description !== undefined) drafts.push({ key: 'descriptionChanged', icon: 'i-tabler-pencil', params: { subject } })
    if (changes.status !== undefined) {
      drafts.push(statusLine(previous, { status: changes.status, statusName: changes.statusName }, 'completed', 'reopened', 'statusMoved', 'statusSet', { subject }))
    }
    if (changes.epicKey !== undefined) {
      const from = previous?.epicKey ?? undefined
      const to = changes.epicKey ?? undefined
      const icon = 'i-tabler-flag'
      drafts.push(to && from
        ? { key: 'epicChanged', icon, params: { subject, from, to } }
        : to
          ? { key: 'epicLinked', icon, params: { subject, epic: to } }
          : from
            ? { key: 'epicUnlinked', icon, params: { subject, epic: from } }
            : { key: 'epicUnlinkedAny', icon, params: { subject } })
    }
    return drafts.length ? drafts : [generic]
  }

  const { action, taskKey, title, changes, previous } = entry.payload
  const task = title ? `${taskKey} ${title}` : taskKey
  if (action === 'created') return [{ key: 'taskCreated', icon: 'i-tabler-plus', params: { task }, group: 'taskCreated' }]
  if (action === 'deleted') return [{ key: 'taskDeleted', icon: 'i-tabler-trash', params: { task }, group: 'taskDeleted' }]
  if (action === 'moved') return [{ key: 'taskReordered', icon: 'i-tabler-arrows-sort', params: { task } }]

  const drafts: Draft[] = []
  if (changes?.dueDate !== undefined) {
    drafts.push({ key: 'taskDueChanged', icon: 'i-tabler-calendar', params: { task, fromDate: previous?.dueDate ?? 'none', toDate: changes.dueDate ?? 'none' } })
  }
  if (changes?.priority !== undefined) {
    drafts.push({ key: 'taskPriorityChanged', icon: 'i-tabler-pencil', params: { task, fromPriority: previous?.priority ?? 'none', toPriority: changes.priority ?? 'none' } })
  }
  if (changes?.title !== undefined) drafts.push({ key: 'taskRenamed', icon: 'i-tabler-pencil', params: { task: taskKey, title: changes.title } })
  if (changes?.description !== undefined) drafts.push({ key: 'taskDescriptionChanged', icon: 'i-tabler-pencil', params: { task } })
  if (changes?.status !== undefined) {
    drafts.push(statusLine(previous, { status: changes.status, statusName: changes.statusName }, 'taskCompleted', 'taskReopened', 'taskStatusMoved', 'taskStatusSet', { task }))
  }
  return drafts.length ? drafts : [generic]
}

/**
 * Turns the API's newest-first events into chronological readable entries.
 * Consecutive task creations, completions or deletions by one actor collapse into a single counted entry,
 * and so do consecutive assignment changes.
 */
export function buildActivity(events: readonly ActivityInput[], subject: ActivitySubject): ActivityEntry[] {
  const entries: (ActivityEntry & { group?: string, actorId: string })[] = []

  for (const event of [...events].reverse()) {
    for (const [index, draft] of draftsFor(event, subject).entries()) {
      const { group, tone = 'neutral', ...rest } = draft
      const entry = {
        ...rest,
        tone,
        id: index ? `${event.id}:${index}` : event.id,
        actor: event.actor.name,
        agent: event.actor.agent,
        app: event.actor.app,
        actorId: event.actor.id,
        occurredAt: event.occurredAt,
        group
      }
      const last = entries.at(-1)
      // One save that assigns (or unassigns) several people writes its events at one moment, in no fixed order: one line for them.
      const sameSave = entry.people && entries.findLast(other => other.people && other.key === entry.key && other.actorId === entry.actorId && other.occurredAt === entry.occurredAt)
      if (sameSave) {
        sameSave.people = [...sameSave.people!, ...entry.people!].sort((a, b) => Number(b.self) - Number(a.self))
        continue
      }
      if (group && last?.group === group && last.actorId === event.actor.id) {
        last.count = (last.count ?? 1) + 1
        last.params = { task: entry.params.task, count: last.count }
        last.occurredAt = event.occurredAt
      } else {
        entries.push(entry)
      }
    }
  }

  const runs: (typeof entries)[] = []
  for (const entry of entries) {
    const run = runs.at(-1)
    if (entry.people && run?.[0]?.people && run[0].actorId === entry.actorId) run.push(entry)
    else runs.push([entry])
  }

  const plain = ({ group: _group, actorId: _actorId, ...entry }: (typeof entries)[number]): ActivityEntry => ({ ...entry, params: { subject, ...entry.params } })
  return runs.map((run) => {
    if (run.length === 1) return plain(run[0]!)
    const { people: _people, ...last } = plain(run.at(-1)!)
    return { ...last, key: 'assigneesChanged', icon: 'i-tabler-users', count: run.length, changes: run.map(plain) }
  })
}
