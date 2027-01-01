import { z } from 'zod'

import { CARD_PRIORITIES, CARD_STATUSES, CARD_TYPES, ISSUE_KINDS } from '../constants/card'
import { PROJECT_MEMBER_ROLES, PROJECT_PREFIX_REGEX } from '../constants/project'
import { boardCardFieldSchema, cardCustomFieldValueResponseSchema, customFieldValuesInputSchema } from './custom-field'
import { labelResponseSchema } from './label'

export const cardTitleSchema = z.string().trim().min(1).max(200)
export const cardDescriptionSchema = z.string().max(10_000)
// The services check it exists in the project.
const cardBacklogSectionSchema = z.string().min(1).max(36)
  .describe('A backlog section key of the project: inbox, refined, ready or a UUID.')
// A status category: what overviews, filters and sprint progress work from.
export const cardStatusSchema = z.enum(CARD_STATUSES)
export const cardStatusInputSchema = z.string().trim().min(1).max(40)
  .describe('A status name of the project (any case), or a category: todo, in_progress or done.')
export const dueDateSchema = z.iso.date().refine(value => !value.startsWith('0000')).nullable()
export const prioritySchema = z.enum(CARD_PRIORITIES).nullable()
export const estimateSchema = z.int32().positive().nullable()
export const issueKindSchema = z.enum(ISSUE_KINDS).nullable()
export const cardTypeSchema = z.enum(CARD_TYPES)
/** One of the project's card types, as a card carries it. `color` is a label colour, `icon` a Tabler icon name. */
export const cardTypeReferenceSchema = z.object({ id: z.uuid(), name: z.string(), icon: z.string(), color: z.string() })
const issueKindInputSchema = issueKindSchema.optional()
  .describe('Deprecated, use the card type: `story` and `bug` are those Main types, null is Issue.')
export const cardKeySchema = z.string().refine((value) => {
  const separator = value.lastIndexOf('-')

  return PROJECT_PREFIX_REGEX.test(value.slice(0, separator))
    && /^[1-9]\d*$/.test(value.slice(separator + 1))
    && Number(value.slice(separator + 1)) <= 2_147_483_647
}).meta({ description: 'A card key: the project prefix and a number.', pattern: '^[A-Z][A-Z0-9]{1,3}-[1-9][0-9]*$', examples: ['CF-42'] })

export const assigneeIdsSchema = z.array(z.string().min(1).max(100)).max(50).transform(ids => [...new Set(ids)])
  .describe('The people to assign: user ids of Owners and Members of the project. A repeated id counts once.')

export const labelIdsSchema = z.array(z.uuid()).max(50).transform(ids => [...new Set(ids)])
  .describe('The labels to add: ids of active labels of the project. A repeated id counts once.')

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
  issueKind: issueKindInputSchema,
  cardTypeId: z.uuid().optional().describe('A Main card type of the project (see the project\'s cardTypes). Wins over issueKind. An archived type is refused. Left out, the card gets the first active Main type.'),
  backlogSection: cardBacklogSectionSchema.default('inbox'),
  epicKey: cardKeySchema.nullable().optional(),
  assigneeIds: assigneeIdsSchema.optional(),
  labelIds: labelIdsSchema.optional(),
  status: cardStatusInputSchema.optional()
    .describe('A status name of the project (any case), or a category: todo, in_progress or done. Left out, the card starts in the first to do status.')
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

// `<field id>:<operator>:<value>`; the value is everything after the second colon. No NUL: PostgreSQL refuses it.
export const customFieldFilterSchema = z.string().max(600)
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:(contains|gte|lte|is):[^\0]+$/i)
  .transform((filter) => {
    const [fieldId, op, ...value] = filter.split(':')
    return { fieldId: fieldId!.toLowerCase(), op: op as 'contains' | 'gte' | 'lte' | 'is', value: value.join(':') }
  })

export type CustomFieldFilter = z.output<typeof customFieldFilterSchema>

/** Query of GET /cards (the backlog): cards with any of the values of each filter. */
export const cardListQuerySchema = z.strictObject({
  label: repeatable(z.uuid()).describe('Label ids; repeat for cards with any of them.'),
  epic: repeatable(cardKeySchema).describe('Epic keys; repeat for cards in any of them.'),
  status: repeatable(cardStatusSchema).describe('Status categories; repeat for cards in any of them.'),
  assignee: repeatable(z.string().min(1).max(100)).describe('User ids, `me` for the caller or `unassigned` for cards with nobody assigned; repeat for any of them.'),
  field: repeatable(customFieldFilterSchema).describe('Custom field filters, `<field id>:<operator>:<value>`. Text takes `contains`; number, currency and date `gte` and `lte`; range `gte` and `lte` too, matching ranges that overlap from there up or up to there; checkbox `is:true` or `is:false` (which includes no value); single select `is:<option id>`, repeated for any of them. URL fields cannot be filtered. A filter on an archived or unknown field is ignored.'),
  archived: z.stringbool().default(false).describe('`true` for the archived issues instead, done ones included, most recently archived first.')
})

/** Query of GET /board/cards: the board's columns are the statuses, so no status filter. `recent`: Done holds only
 * cards finished lately; `all` adds the older ones. */
export const boardCardsQuerySchema = cardListQuerySchema.omit({ status: true, archived: true }).extend({
  done: z.enum(['recent', 'all']).default('recent').describe('`recent`: only cards finished lately in Done; `all` adds the older ones.')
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
  issueKind: issueKindInputSchema,
  title: cardTitleSchema.optional(),
  description: z.preprocess(
    value => value === '' ? null : value,
    cardDescriptionSchema.nullable().optional()
  ),
  status: cardStatusInputSchema.optional(),
  customFields: customFieldValuesInputSchema.optional().describe('Issues only: by field id, a value sets it and null clears it.'),
  assigneeIds: assigneeIdsSchema.optional().describe('Replaces the assignees of the card: a person missing from the list is unassigned, `[]` clears.'),
  cardTypeId: z.uuid().optional().describe('Another card type, of any level. Send it alone or with `parentKey`. Estimate, priority and status that the new level cannot hold are cleared.'),
  parentKey: cardKeySchema.nullable().optional().describe('With `cardTypeId`: the epic (Main types) or issue (Steps) the card goes under. Left out, a card that stays on its level keeps its parent.')
}).refine(value => Object.values(value).some(value => value !== undefined), 'At least one card field is required')
  .refine(({ cardTypeId, parentKey, ...rest }) => cardTypeId === undefined
    ? parentKey === undefined
    : Object.values(rest).every(value => value === undefined), '`cardTypeId` changes the type only, with `parentKey` for a new parent')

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
  cardType: cardTypeReferenceSchema.optional(),
  parentCardId: z.uuid().nullable().default(null),
  parentCardKey: cardKeySchema.nullable().default(null),
  title: cardTitleSchema,
  description: cardDescriptionSchema.nullable(),
  backlogSection: cardBacklogSectionSchema,
  status: cardStatusSchema.describe('The category of the card\'s status; statusId and statusName are the project\'s own status.'),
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

export const createdCardResponseSchema = cardResponseSchema.extend({ labels: z.array(cardLabelSchema) })

export const cardSummaryResponseSchema = cardResponseSchema.omit({
  description: true
}).extend({
  hasSubtasks: z.boolean().optional(),
  epic: epicReferenceSchema.optional(),
  // On backlog and board cards.
  labels: z.array(cardLabelSchema).optional(),
  // On the backlog's archived list.
  archivedAt: z.iso.datetime().nullable().optional(),
  // On board cards: the values of the fields shown on cards. On table rows: every active field.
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

export const TABLE_CARD_SORTS = ['key', 'title', 'status', 'section', 'priority', 'estimate', 'dueDate'] as const
export const TABLE_CARDS_MAX_LIMIT = 100

/** Query of GET /cards/table: the backlog filters, one sort column and a page. */
export const tableCardsQuerySchema = cardListQuerySchema.omit({ archived: true }).extend({
  q: z.string().trim().max(200).refine(value => !value.includes('\0')).optional().describe('Text in the key or title, ignoring case.'),
  kind: repeatable(z.enum(['story', 'bug', 'unspecified'])).describe('Issue kinds (`unspecified`: none set); repeat for any of them.'),
  cardType: repeatable(z.uuid()).describe('Main card type ids; repeat for any of them.'),
  section: repeatable(z.string().min(1).max(36).refine(value => !value.includes('\0'))).describe('Backlog section keys; repeat for issues in any of them.'),
  sort: z.union([z.enum(TABLE_CARD_SORTS), z.uuid()]).default('key').describe('A column, or the id of a custom field.'),
  direction: z.enum(['asc', 'desc']).default('asc').describe('Issues without a value come last in both directions.'),
  limit: z.coerce.number().int().min(1).max(TABLE_CARDS_MAX_LIMIT).default(50),
  cursor: z.string().max(2000).optional().describe('`nextCursor` of the previous page, with the same sort and direction.')
})

export const tableCardsResponseSchema = z.object({
  items: cardListResponseSchema,
  // Left out on the last page.
  nextCursor: z.string().optional(),
  matching: z.int().describe('Issues that match the filters and search, on all pages.'),
  total: z.int().describe('Issues in the table with no filter or search.')
})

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

/** Query of GET /projects/:id/epics. Anything but `true` leaves archived epics out. */
export const epicListQuerySchema = z.object({
  archived: z.enum(['true', 'false']).optional().catch(undefined).describe('`true` adds the archived epics.')
})

/** Query of GET /card-references. */
export const cardReferencesQuerySchema = z.strictObject({
  key: repeatable(z.string().max(40)).describe('Card keys; repeat for several. Unknown keys are left out of the answer.')
})

/** Query of GET /projects/:id/cards/search: a key or title fragment, and the card being edited, left out. */
export const cardSearchQuerySchema = z.strictObject({
  q: z.string().max(200).default('').describe('Part of a key or title.'),
  links: z.literal('true').optional().describe('`true` to search every active project the caller can read, epics left out.'),
  exclude: cardKeySchema.optional().describe('A card to leave out.')
})

/** A card a Markdown link points at: what its reference chip and hover preview show. */
export const cardReferenceResponseSchema = cardResponseSchema.pick({ key: true, type: true, title: true, status: true, statusName: true }).extend({
  epic: epicReferenceSchema,
  issueKind: issueKindSchema.optional(),
  cardType: cardTypeReferenceSchema.optional(),
  /** The project's name, when the link picker finds a card in another project. */
  project: z.string().optional(),
  taskCount: z.int().nonnegative(),
  doneTaskCount: z.int().nonnegative()
})

export const cardReferenceListResponseSchema = z.array(cardReferenceResponseSchema)

export type CardReference = z.infer<typeof cardReferenceResponseSchema>

export const createLinkSchema = z.strictObject({
  target: cardKeySchema,
  kind: z.enum(['blocks', 'duplicates', 'relates_to']).describe('What this card does to the target.')
})
export const relationshipSchema = z.enum([...createLinkSchema.shape.kind.options, 'blocked_by', 'duplicated_by'])
export type CreateLink = z.infer<typeof createLinkSchema>

/** A link as one of its cards sees it: the other card and how this card relates to it. */
export const cardLinkSchema = cardReferenceResponseSchema.pick({ key: true, type: true, title: true, status: true, statusName: true }).extend({
  id: z.uuid(),
  relationship: relationshipSchema,
  archived: z.boolean(),
  project: z.string().optional().describe('The project name of the other card, when it is in another project.')
})
export const cardLinkListResponseSchema = z.array(cardLinkSchema)
/** What creating or removing a link answers. */
export const cardLinkChangeResponseSchema = cardLinkSchema.pick({ id: true })
export type CardLink = z.infer<typeof cardLinkSchema>
