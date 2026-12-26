import { z } from 'zod'

import { PROJECT_MODES, SECTION_TYPES } from '#shared/constants/project'
import { createProjectSchema } from '#shared/contracts/project'
import { sectionResponseSchema } from '#shared/contracts/section'

import { draftsFor, type ActivityEntry, type ActivityInput, type ActivityPerson } from './card-activity'
import { dayKey } from './format-date'

/** Consecutive same-kind events by one actor merge while each is at most this far from the previous one. */
export const MERGE_WINDOW_MS = 10 * 60 * 1000

/** Draft keys whose lines read naturally as "created 3 epics: CF-1, CF-2, CF-3"; each has a `projects.timeline.merged` string. */
const MERGEABLE = new Set(['created', 'createdEpic', 'completed', 'reopened', 'deleted', 'reordered', 'descriptionChanged', 'movedSection'])

export type TimelineInput = ActivityInput & { card: { key: string, title: string, type: string } | null }

/** The card a line is about; `href` is missing when the card no longer exists, so it renders as plain text. */
/** `key` alone is what a merged line shows; `label` adds the title for a single-card line. */
export type TimelineSubject = { key?: string, label?: string, href?: string }

export type TimelineEntry = {
  id: string
  actor: string
  agent?: boolean
  actorId: string
  occurredAt: string
  icon: string
  tone: ActivityEntry['tone']
  /** Full i18n keypath: `cards.activity.*` for one card, `projects.timeline.merged.*` for a merged line. */
  keypath: string
  params: ActivityEntry['params']
  /** One per card, oldest first. More than one means a merged line. */
  subjects: TimelineSubject[]
  count: number
  kind: string
  /** The people an assign or unassign line names. */
  people?: ActivityPerson[]
}

export type TimelineDay = { key: string, entries: TimelineEntry[] }

export type ProjectTimeline = {
  days: TimelineDay[]
  /** The creation of the project, kept apart because it closes the timeline. */
  start?: { id: string, actor: string, agent?: boolean, occurredAt: string, name: string, prefix: string }
}

// Only the key and title are read, never the rest of the payload.
function peekCard(payload: unknown) {
  const { key, title } = (payload ?? {}) as Record<string, unknown>
  return typeof key === 'string' ? { key, title: typeof title === 'string' ? title : undefined } : undefined
}

function subjectOf(event: TimelineInput): TimelineSubject {
  if (event.card) return { key: event.card.key, label: `${event.card.key} ${event.card.title}`, href: `/cards/${encodeURIComponent(event.card.key)}` }
  const known = peekCard(event.payload)
  return { key: known?.key, label: known && (known.title ? `${known.key} ${known.title}` : known.key) }
}

const sectionEventPayload = z.object({
  name: sectionResponseSchema.shape.name,
  previousName: sectionResponseSchema.shape.name.optional(),
  destinationName: sectionResponseSchema.shape.name.optional(),
  movedCards: z.int().nonnegative().optional(),
  type: z.enum(SECTION_TYPES).optional()
})

// "added the section Sprint 13" / "renamed the section Inbox to Triage" / "moved the section Sprint 13"; never merged, since each names a section.
function sectionDraft(event: TimelineInput) {
  if (event.type === 'project.board_section_changed') {
    const payload = sectionEventPayload.safeParse(event.payload)
    return payload.success ? { key: 'boardSectionChanged', icon: 'i-tabler-layout-columns', params: { name: payload.data.name } } : undefined
  }
  if (event.type === 'project.renamed') {
    const payload = z.object({ name: z.string(), previousName: z.string() }).safeParse(event.payload)
    return payload.success ? { key: 'renamed', icon: 'i-tabler-pencil', params: payload.data } : undefined
  }
  if (event.type === 'project.mode_changed') {
    const payload = z.object({ mode: z.enum(PROJECT_MODES) }).safeParse(event.payload)
    return payload.success
      ? { key: payload.data.mode === 'sprints' ? 'modeSprints' : 'modeKanban', icon: 'i-tabler-layout-columns', params: {} }
      : undefined
  }
  if (event.type === 'section.sprint_completed') {
    const payload = sectionEventPayload.safeParse(event.payload)
    return payload.success ? { key: 'sprintCompleted', icon: 'i-tabler-flag-check', params: { name: payload.data.name } } : undefined
  }
  if (event.type === 'section.sprint_started') {
    const payload = sectionEventPayload.safeParse(event.payload)
    return payload.success ? { key: 'sprintStarted', icon: 'i-tabler-player-play', params: { name: payload.data.name } } : undefined
  }
  if (event.type === 'section.type_changed') {
    const payload = sectionEventPayload.safeParse(event.payload)
    return payload.success && payload.data.type
      ? { key: payload.data.type === 'sprint' ? 'sectionTypeSprint' : 'sectionTypeList', icon: 'i-tabler-flag', params: { name: payload.data.name } }
      : undefined
  }
  if (event.type !== 'section.created' && event.type !== 'section.renamed' && event.type !== 'section.moved' && event.type !== 'section.deleted') return
  const payload = sectionEventPayload.safeParse(event.payload)
  if (!payload.success) return
  const { name, previousName, destinationName, movedCards } = payload.data
  if (event.type === 'section.deleted') {
    return destinationName && movedCards
      ? { key: 'sectionDeletedMoved', icon: 'i-tabler-trash', params: { name, destination: destinationName } }
      : { key: 'sectionDeleted', icon: 'i-tabler-trash', params: { name } }
  }
  if (event.type === 'section.moved') return { key: 'sectionMoved', icon: 'i-tabler-arrows-move-vertical', params: { name } }
  if (event.type === 'section.created') {
    return payload.data.type === 'sprint'
      ? { key: 'sprintCreated', icon: 'i-tabler-flag', params: { name } }
      : { key: 'sectionCreated', icon: 'i-tabler-plus', params: { name } }
  }
  return !previousName
    ? { key: 'sectionCreated', icon: 'i-tabler-plus', params: { name } }
    : { key: 'sectionRenamed', icon: 'i-tabler-pencil', params: { name, previousName } }
}

/**
 * Maps the API's newest-first events to day groups of readable entries. Sentences come from the card
 * activity logic with the card itself as the subject. Consecutive events of the same kind by the same actor
 * on the same day, each within MERGE_WINDOW_MS of the previous one, collapse into one counted line.
 */
export function buildProjectTimeline(events: readonly TimelineInput[], timeZone?: string | null): ProjectTimeline {
  let start: ProjectTimeline['start']
  const entries: TimelineEntry[] = []

  for (const event of [...events].reverse()) {
    if (event.type === 'project.created') {
      const payload = createProjectSchema.safeParse(event.payload)
      if (payload.success) {
        start = { id: event.id, actor: event.actor.name, agent: event.actor.agent, occurredAt: event.occurredAt, ...payload.data }
        continue
      }
    }
    const sectionLine = sectionDraft(event)
    if (sectionLine) {
      entries.push({
        id: event.id,
        actor: event.actor.name,
        agent: event.actor.agent,
        actorId: event.actor.id,
        occurredAt: event.occurredAt,
        icon: sectionLine.icon,
        tone: 'neutral',
        keypath: `projects.timeline.${sectionLine.key}`,
        params: sectionLine.params,
        subjects: [],
        count: 1,
        kind: event.id
      })
      continue
    }
    const subject = subjectOf(event)
    for (const [index, draft] of draftsFor(event, event.card?.type === 'epic' ? 'epic' : 'issue').entries()) {
      const { params, key, icon, tone = 'neutral', people } = draft
      // Same kind: same sentence with the same section or status change.
      const kind = [key, params.section, params.fromStatus, params.fromStatusName, params.toStatus, params.toStatusName, params.createdStatus].join('|')
      const entry: TimelineEntry = {
        id: index ? `${event.id}:${index}` : event.id,
        actor: event.actor.name,
        agent: event.actor.agent,
        actorId: event.actor.id,
        occurredAt: event.occurredAt,
        icon,
        tone,
        keypath: people ? `projects.timeline.${key}` : `cards.activity.${key}`,
        params,
        subjects: params.task ? [] : [subject],
        count: 1,
        kind,
        people
      }
      const last = entries.at(-1)
      // One save that assigns (or unassigns) several people on one card: one line, as on the card.
      const sameSave = people && entries.findLast(other => other.people && other.kind === kind && other.actorId === entry.actorId && other.occurredAt === entry.occurredAt && other.subjects[0]?.label === subject.label)
      if (sameSave) {
        sameSave.people = [...sameSave.people!, ...people].sort((a, b) => Number(b.self) - Number(a.self))
        continue
      }
      // A merged line cannot name a card's own status, so a card created in one keeps its own line.
      const mergeable = MERGEABLE.has(key)
        && !params.createdStatus
        && last?.kind === kind
        && last.actorId === entry.actorId
        && dayKey(last.occurredAt, timeZone) === dayKey(entry.occurredAt, timeZone)
        && Date.parse(entry.occurredAt) - Date.parse(last.occurredAt) <= MERGE_WINDOW_MS
      if (!mergeable) {
        entries.push(entry)
        continue
      }
      const labelled = (candidate: TimelineSubject) => last.subjects.some(known => known.label === candidate.label)
      if (!labelled(subject)) {
        last.subjects.push(subject)
        last.keypath = `projects.timeline.merged.${key}`
        last.count = last.subjects.length
      }
      last.occurredAt = entry.occurredAt
    }
  }

  const days: TimelineDay[] = []
  for (const entry of entries.reverse()) {
    const key = dayKey(entry.occurredAt, timeZone)
    if (days.at(-1)?.key === key) days.at(-1)!.entries.push(entry)
    else days.push({ key, entries: [entry] })
  }
  return { days, start }
}
