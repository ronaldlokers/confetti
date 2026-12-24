import { z } from 'zod'

import { CARD_PRIORITIES, CARD_STATUSES, CARD_TYPES, ISSUE_KINDS } from '../constants/card'
import { PROJECT_MEMBER_ROLES, PROJECT_PREFIX_REGEX } from '../constants/project'
import { boardCardFieldSchema, cardCustomFieldValueResponseSchema, customFieldValuesInputSchema } from './custom-field'
import { labelResponseSchema } from './label'

export const cardTitleSchema = z.string().trim().min(1).max(200)
export const cardDescriptionSchema = z.string().max(10_000)
// A section key of the project: inbox, refined, ready or a uuid; the services check it exists in the project.
const cardBacklogSectionSchema = z.string().min(1).max(36)
// A status category: what overviews, filters and sprint progress work from.
export const cardStatusSchema = z.enum(CARD_STATUSES)
// A status as a client sends it: a status name of the project (any case), or a category such as `done`.
export const cardStatusInputSchema = z.string().trim().min(1).max(40)
export const dueDateSchema = z.iso.date().refine(value => !value.startsWith('0000')).nullable()
export const prioritySchema = z.enum(CARD_PRIORITIES).nullable()
export const estimateSchema = z.int32().positive().nullable()
export const issueKindSchema = z.enum(ISSUE_KINDS).nullable()
export const cardTypeSchema = z.enum(CARD_TYPES)
export const cardKeySchema = z.string().refine((value) => {
  const separator = value.lastIndexOf('-')

  return PROJECT_PREFIX_REGEX.test(value.slice(0, separator))
    && /^[1-9]\d*$/.test(value.slice(separator + 1))
    && Number(value.slice(separator + 1)) <= 2_147_483_647
})

/** The people to assign: user ids of Owners and Members of the project. A repeated id counts once. */
export const assigneeIdsSchema = z.array(z.string().min(1).max(100)).max(50).transform(ids => [...new Set(ids)])

/** A person on a card: first assigned first. */
export const cardAssigneeSchema = z.object({
  id: z.string(),
  name: z.string(),
  image: z.string().nullable(),
  // An AI agent of the project rather than a person.
  agent: z.boolean()
})

/** Someone who watches a card, and why. The reasons are in the order they apply; `watching` is the person's own choice. */
export const cardWatcherSchema = cardAssigneeSchema.extend({ reason: z.enum(['author', 'assignee', 'commented', 'watching']) })

/** Who can be assigned in a project: its Owners and Members, agents included. */
export const assignablePersonSchema = cardAssigneeSchema.extend({ role: z.enum(['owner', 'member']) })

export const assignableListResponseSchema = z.object({ items: z.array(assignablePersonSchema) })

/** Who can be mentioned in a project: everyone in it, Viewers and agents included. */
export const mentionablePersonSchema = cardAssigneeSchema.extend({ role: z.enum(PROJECT_MEMBER_ROLES), you: z.boolean() })

export const mentionableListResponseSchema = z.object({ items: z.array(mentionablePersonSchema) })

export const createEpicSchema = z.strictObject({
  dueDate: dueDateSchema.optional(),
  title: cardTitleSchema,
  description: cardDescriptionSchema
    .nullable()
    .optional()
    .transform(value => value === undefined || value === '' ? null : value)
})

export const createCardSchema = createEpicSchema.extend({
  priority: prioritySchema.optional(),
  estimate: estimateSchema.optional(),
  issueKind: issueKindSchema.optional(),
  backlogSection: cardBacklogSectionSchema.default('inbox'),
  epicKey: cardKeySchema.nullable().optional(),
  assigneeIds: assigneeIdsSchema.optional()
})

export const updateCardEpicSchema = z.strictObject({
  epicKey: cardKeySchema.nullable()
})

export const createTaskSchema = z.strictObject({
  dueDate: dueDateSchema.optional(),
  priority: prioritySchema.optional(),
  title: cardTitleSchema
})

export const moveTaskSchema = z.strictObject({
  beforeTaskKey: cardKeySchema.nullable()
})

// A repeatable query value: one arrives as a string, several as an array.
const repeatable = <T extends z.ZodType>(item: T) => z.preprocess(
  value => value === undefined ? [] : [value].flat(),
  z.array(item).max(50)
)

// `?label=<id>`, `?epic=<key>`, `?status=<status>`, `?assignee=<user id|me|unassigned>`, each repeatable: cards with
// any of the values of each filter. `me` is the caller; `unassigned` the cards with nobody assigned.
// `?archived=true`: the archived issues instead, done ones included, most recently archived first.
/** Query of GET /cards (the backlog). */
export const cardListQuerySchema = z.strictObject({
  label: repeatable(z.uuid()),
  epic: repeatable(cardKeySchema),
  status: repeatable(cardStatusSchema),
  assignee: repeatable(z.string().min(1).max(100)),
  archived: z.stringbool().default(false)
})

/** Query of GET /board/cards: the board's columns are the statuses, so no status filter. `recent`: Done holds only
 * cards finished lately; `all` adds the older ones. */
export const boardCardsQuerySchema = cardListQuerySchema.omit({ status: true, archived: true }).extend({
  done: z.enum(['recent', 'all']).default('recent')
})

export const moveCardSchema = z.strictObject({
  backlogSection: cardBacklogSectionSchema,
  beforeCardKey: cardKeySchema.nullable(),
  status: cardStatusInputSchema.optional()
})

export const updateCardSchema = z.strictObject({
  dueDate: dueDateSchema.optional(),
  priority: prioritySchema.optional(),
  estimate: estimateSchema.optional(),
  issueKind: issueKindSchema.optional(),
  title: cardTitleSchema.optional(),
  description: z.preprocess(
    value => value === '' ? null : value,
    cardDescriptionSchema.nullable().optional()
  ),
  status: cardStatusInputSchema.optional(),
  // Issues only: by field id, a value sets it and null clears it.
  customFields: customFieldValuesInputSchema.optional(),
  // Replaces the card's assignees: a person missing from the list is unassigned, `[]` clears.
  assigneeIds: assigneeIdsSchema.optional()
}).refine(value => Object.values(value).some(value => value !== undefined), 'At least one card field is required')

export const moveBacklogCardsSchema = z.strictObject({
  fromSection: cardBacklogSectionSchema,
  toSection: cardBacklogSectionSchema,
  cardKeys: z.array(cardKeySchema).min(1).refine(keys => new Set(keys).size === keys.length)
})

export const cardResponseSchema = z.object({
  blockers: z.array(z.object({ key: cardKeySchema, active: z.boolean() })).optional(),
  dueDate: dueDateSchema.optional(),
  id: z.uuid(),
  key: cardKeySchema,
  type: cardTypeSchema.default('issue'),
  priority: prioritySchema.optional(),
  estimate: estimateSchema.optional(),
  issueKind: issueKindSchema.optional(),
  parentCardId: z.uuid().nullable().default(null),
  parentCardKey: cardKeySchema.nullable().default(null),
  title: cardTitleSchema,
  description: cardDescriptionSchema.nullable(),
  backlogSection: cardBacklogSectionSchema,
  // The category of the card's status; statusId and statusName are the project's own status.
  status: cardStatusSchema,
  statusId: z.uuid(),
  statusName: z.string(),
  rank: z.int().positive(),
  // On every card a response lists or returns after a change (not on references or search results).
  assignees: z.array(cardAssigneeSchema).optional(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime()
})

const epicReferenceSchema = cardResponseSchema.pick({ key: true, title: true }).nullable()

// A label on a card: active or archived, by name ignoring case.
const cardLabelSchema = labelResponseSchema.omit({ cardCount: true })

export const cardSummaryResponseSchema = cardResponseSchema.omit({
  description: true
}).extend({
  hasSubtasks: z.boolean().optional(),
  epic: epicReferenceSchema.optional(),
  // On backlog and board cards.
  labels: z.array(cardLabelSchema).optional(),
  // On the backlog's archived list.
  archivedAt: z.iso.datetime().nullable().optional(),
  // On board cards: the values of the fields shown on cards.
  customFields: z.array(boardCardFieldSchema).optional()
})

export const cardDetailResponseSchema = cardResponseSchema.extend({
  completedAt: z.iso.datetime().nullable().default(null),
  createdBy: z.object({ name: z.string() }).nullable().default(null),
  // Set while archived: when, and who archived it (from the latest card.archived event).
  archivedAt: z.iso.datetime().nullable().default(null),
  archivedBy: z.object({ name: z.string() }).nullable().default(null),
  project: z.object({
    id: z.uuid(),
    name: z.string().trim().min(1).max(100)
  }),
  tasks: z.array(cardResponseSchema.omit({ description: true })).default([]),
  epic: epicReferenceSchema.default(null),
  issues: z.array(cardSummaryResponseSchema).default([]),
  labels: z.array(cardLabelSchema).default([]),
  assignees: z.array(cardAssigneeSchema).default([]),
  watchers: z.array(cardWatcherSchema).default([]),
  // Issues only: the fields that hold a value.
  customFields: z.array(cardCustomFieldValueResponseSchema).optional()
})

export const epicSummaryResponseSchema = cardSummaryResponseSchema.extend({
  issueCount: z.int().nonnegative(),
  doneCount: z.int().nonnegative(),
  inProgressCount: z.int().nonnegative()
})

export const epicListResponseSchema = z.array(epicSummaryResponseSchema)

export const cardListResponseSchema = z.array(cardSummaryResponseSchema)

export const moveBacklogCardsResponseSchema = z.object({
  cards: cardListResponseSchema
})

export type CreateCardInput = z.output<typeof createCardSchema>
export type CreateEpicInput = z.output<typeof createEpicSchema>
export type UpdateCardEpicInput = z.output<typeof updateCardEpicSchema>
export type CreateTaskInput = z.output<typeof createTaskSchema>
export type MoveTaskInput = z.output<typeof moveTaskSchema>
export type MoveCardInput = z.output<typeof moveCardSchema>
export type UpdateCardInput = z.output<typeof updateCardSchema>
export type MoveBacklogCardsInput = z.output<typeof moveBacklogCardsSchema>
export type CardResponse = z.output<typeof cardResponseSchema>
export type CardAssignee = z.output<typeof cardAssigneeSchema>
export type AssignablePerson = z.output<typeof assignablePersonSchema>
export type AssignableListResponse = z.output<typeof assignableListResponseSchema>
export type MentionablePerson = z.output<typeof mentionablePersonSchema>
export type MentionableListResponse = z.output<typeof mentionableListResponseSchema>
export type CardDetailResponse = z.output<typeof cardDetailResponseSchema>
export type CardLabelResponse = z.output<typeof cardLabelSchema>
export type EpicSummaryResponse = z.output<typeof epicSummaryResponseSchema>
export type BoardDoneFilter = z.output<typeof boardCardsQuerySchema>['done']
export type CardSummaryResponse = z.output<typeof cardSummaryResponseSchema>

/** Query of GET /card-references: `?key=<key>`, repeatable. */
export const cardReferencesQuerySchema = z.strictObject({
  key: repeatable(z.string().max(40))
})

/** Query of GET /projects/:id/cards/search: a key or title fragment, and the card being edited, left out. */
export const cardSearchQuerySchema = z.strictObject({
  q: z.string().max(200).default(''),
  links: z.literal('true').optional(),
  exclude: cardKeySchema.optional()
})

/** A card a Markdown link points at: what its reference chip and hover preview show. */
export const cardReferenceResponseSchema = cardResponseSchema.pick({ key: true, type: true, title: true, status: true }).extend({
  epic: epicReferenceSchema,
  issueKind: issueKindSchema.optional(),
  /** The project's name, when the link picker finds a card in another project. */
  project: z.string().optional(),
  taskCount: z.int().nonnegative(),
  doneTaskCount: z.int().nonnegative()
})

export const cardReferenceListResponseSchema = z.array(cardReferenceResponseSchema)

export type CardReference = z.infer<typeof cardReferenceResponseSchema>

export const createLinkSchema = z.strictObject({
  target: cardKeySchema,
  kind: z.enum(['blocks', 'duplicates', 'relates_to'])
})
export const relationshipSchema = z.enum([...createLinkSchema.shape.kind.options, 'blocked_by', 'duplicated_by'])
export type CreateLink = z.infer<typeof createLinkSchema>
export type CardLink = Pick<CardReference, 'key' | 'type' | 'title' | 'status'> & {
  id: string
  relationship: z.infer<typeof relationshipSchema>
  archived: boolean
  /** The other card's project name, when it is not this card's project. */
  project?: string
}
