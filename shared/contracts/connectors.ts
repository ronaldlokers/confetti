import { z } from 'zod'

// Everything a connector gets and returns is plain JSON, so one could later run outside Confetti. See docs/connectors.md.

export const CONNECTOR_TONES = ['neutral', 'primary', 'success', 'warning', 'error'] as const

/** The icons a connector may draw, besides its own. */
export const CONNECTOR_ICONS = [
  'i-tabler-alert-triangle', 'i-tabler-ban', 'i-tabler-book-2', 'i-tabler-check', 'i-tabler-circle-check', 'i-tabler-clock', 'i-tabler-external-link',
  'i-tabler-folder', 'i-tabler-git-branch', 'i-tabler-git-commit', 'i-tabler-git-merge', 'i-tabler-git-pull-request',
  'i-tabler-info-circle', 'i-tabler-key', 'i-tabler-link', 'i-tabler-lock', 'i-tabler-plug', 'i-tabler-plus',
  'i-tabler-refresh', 'i-tabler-settings', 'i-tabler-trash', 'i-tabler-unlink', 'i-tabler-users', 'i-tabler-webhook', 'i-tabler-x'
]

const MAX_LEVELS = 8
const MAX_NODES = 500

const text = z.string().max(2000)
const tone = z.enum(CONNECTOR_TONES).optional()
const icon = z.string().max(100)
const name = z.string().regex(/^[A-Za-z][\w-]{0,49}$/)
const httpsUrl = z.url({ protocol: /^https$/ }).max(2000)
// Browsers read a backslash as a slash and drop tabs and newlines, so those would lead to another site.
const internalPath = z.string().max(2000).regex(/^\/(?![/\\])[^\s\\]*$/)

export const connectorActionNameSchema = z.string().regex(/^[a-z][a-z0-9-]{0,49}$/)
const params = z.record(name, text)
const option = { value: text, label: text }

export type ConnectorTone = typeof CONNECTOR_TONES[number]

const leaves = [
  z.strictObject({ type: z.literal('heading'), text }),
  // Where Confetti draws its own settings for moving cards as pull requests open and merge. Project pages only.
  z.strictObject({ type: z.literal('cardMoves') }),
  z.strictObject({ type: z.literal('text'), text, tone }),
  z.strictObject({ type: z.literal('icon'), name: icon, tone }),
  z.strictObject({ type: z.literal('badge'), text, tone }),
  z.strictObject({ type: z.literal('link'), text, href: z.union([httpsUrl, internalPath]) }),
  z.strictObject({ type: z.literal('notice'), text, tone }),
  z.strictObject({ type: z.literal('emptyState'), title: text, text: text.optional(), icon: icon.optional() }),
  // A value to take to the other service, with a button that copies it.
  z.strictObject({ type: z.literal('copyField'), label: text, value: text }),
  z.strictObject({ type: z.literal('textField'), name, label: text, value: text.optional(), placeholder: text.optional(), hint: text.optional() }),
  // With an action it runs as soon as another option is picked.
  z.strictObject({ type: z.literal('select'), name, label: text, value: text.optional(), options: z.array(z.strictObject(option)), action: connectorActionNameSchema.optional() }),
  z.strictObject({ type: z.literal('checkboxList'), name, label: text, options: z.array(z.strictObject({ ...option, checked: z.boolean().optional() })) })
] as const

interface ConnectorStack { type: 'stack', boxed?: boolean, children: ConnectorNode[] }
interface ConnectorRow { type: 'row', children: ConnectorNode[] }
export interface ConnectorButton {
  type: 'button'
  text: string
  /** What it is called for a screen reader, when the text alone does not say what it acts on. Starts with the text. */
  label?: string
  action: string
  params?: Record<string, string>
  tone?: ConnectorTone
  icon?: string
  disabled?: boolean
  /** Asks first. Not together with a dialog. */
  confirm?: { title: string, text: string, button: string }
  /** Opens a dialog, whose own button runs the action with the values of the fields in it. */
  dialog?: { title: string, text?: string, children: ConnectorNode[], button: string }
}
export type ConnectorNode = z.infer<typeof leaves[number]> | ConnectorStack | ConnectorRow | ConnectorButton

const nodes: z.ZodType<ConnectorNode[]> = z.lazy(() => z.array(z.discriminatedUnion('type', [
  ...leaves,
  z.strictObject({ type: z.literal('stack'), boxed: z.boolean().optional(), children: nodes }),
  z.strictObject({ type: z.literal('row'), children: nodes }),
  buttonSchema
])))

const buttonSchema = z.strictObject({
  type: z.literal('button'),
  text,
  label: text.optional(),
  action: connectorActionNameSchema,
  params: params.optional(),
  tone,
  icon: icon.optional(),
  disabled: z.boolean().optional(),
  confirm: z.strictObject({ title: text, text, button: text }).optional(),
  dialog: z.strictObject({ title: text, text: text.optional(), children: nodes, button: text }).optional()
}).refine(button => !(button.confirm && button.dialog), 'A button has a confirmation or a dialog, not both')

function childrenOf(node: ConnectorNode) {
  if (node.type === 'button') return node.dialog?.children ?? []
  return 'children' in node ? node.children : []
}

/** The page a connector returns. `ownIcon` is allowed besides the fixed set. */
export const connectorPageSchema = (ownIcon: string) => z.strictObject({
  description: text.optional(),
  children: nodes,
  /** Not drawn: its dialog opens by itself when the person comes back from the other service. */
  openDialog: buttonSchema.refine(button => button.dialog, 'openDialog needs a dialog').optional()
}).superRefine((page, context) => {
  const icons = new Set([...CONNECTOR_ICONS, ownIcon])
  let count = 0
  const top: ConnectorNode[] = page.openDialog ? [...page.children, page.openDialog] : page.children
  for (let level = 1, current = top; current.length; level++, current = current.flatMap(childrenOf)) {
    count += current.length
    if (level > MAX_LEVELS) return context.addIssue(`More than ${MAX_LEVELS} levels`)
    if (count > MAX_NODES) return context.addIssue(`More than ${MAX_NODES} nodes`)
    for (const node of current) {
      const used = node.type === 'icon' ? node.name : 'icon' in node ? node.icon : undefined
      if (used && !icons.has(used)) context.addIssue(`Unknown icon ${used}`)
    }
  }
})

export type ConnectorPage = z.infer<ReturnType<typeof connectorPageSchema>>

export const connectorValuesSchema = z.record(name, z.union([text, z.array(text).max(MAX_NODES)]))
export type ConnectorValues = z.infer<typeof connectorValuesSchema>

const redirect = z.strictObject({
  url: httpsUrl,
  /** Sent as a POST form when given. */
  fields: z.record(z.string().max(100), z.string().max(20_000)).optional()
})

const secrets = z.record(z.string().min(1).max(100), z.string().max(100_000).nullable())

/** The repository's id at the service itself. */
const repositoryId = z.string().min(1).max(100)

/** What an action and a callback answer. */
export const connectorResultSchema = z.strictObject({
  /** Secrets to save; null deletes one. */
  secrets: secrets.optional(),
  /** Repositories the project starts or stops using. `all`: every one of this connector, from its admin page in every project. */
  repositories: z.strictObject({
    connect: z.array(z.strictObject({ id: repositoryId, name: z.string().min(1).max(300), url: httpsUrl })).max(MAX_NODES).optional(),
    disconnect: z.union([z.literal('all'), z.array(repositoryId).max(MAX_NODES)]).optional()
  }).optional(),
  redirect: redirect.optional(),
  /** Shown to the person. */
  error: text.min(1).optional()
})

export const PULL_REQUEST_STATES = ['draft', 'open', 'merged', 'closed'] as const
export type PullRequestState = typeof PULL_REQUEST_STATES[number]
export const PULL_REQUEST_CHECKS = ['none', 'passing', 'failing', 'running'] as const
export type PullRequestChecks = typeof PULL_REQUEST_CHECKS[number]
export const PULL_REQUEST_REVIEWS = ['none', 'approved', 'changes_requested'] as const
export type PullRequestReview = typeof PULL_REQUEST_REVIEWS[number]

/** A pull request as it is now. Confetti finds the card keys in it. */
const pullRequest = z.strictObject({
  repositoryId,
  /** The pull request's id at the service itself. */
  id: z.string().min(1).max(100),
  number: z.number().int().min(1).max(2_147_483_647),
  url: httpsUrl,
  title: text,
  description: z.string().max(1_000_000),
  branch: text,
  /** The branch it merges into. */
  base: text,
  /** The default branch of its repository. */
  defaultBranch: text,
  state: z.enum(PULL_REQUEST_STATES),
  /** The id of its latest commit. When it changes, the checks of the one before are forgotten. */
  head: z.string().max(100),
  /** Of the latest commit. Left out: unchanged. */
  checks: z.enum(PULL_REQUEST_CHECKS).optional(),
  /** Left out: unchanged. */
  review: z.enum(PULL_REQUEST_REVIEWS).optional(),
  /** Whether it comes from a copy of the repository, where anyone can work. It then never moves a card. */
  fork: z.boolean(),
  /** When it was merged. A merge of more than a day ago moves no card. */
  mergedAt: z.iso.datetime({ offset: true }).optional(),
  /** When it last changed at the service. Confetti ignores one that is older than what it has. */
  updatedAt: z.iso.datetime({ offset: true })
})
export type ConnectorPullRequest = z.infer<typeof pullRequest>

/** What a connector makes of a pasted address. Empty when it is not a pull request of this service. */
export const connectorLinkResultSchema = z.strictObject({
  pullRequest: pullRequest.optional(),
  /** `not_connected`: its repository is not among those of the project. `not_found`: the service does not know the pull request. */
  problem: z.enum(['not_connected', 'not_found']).optional()
})
export type ConnectorLinkResult = z.infer<typeof connectorLinkResultSchema>

export const connectorWebhookResultSchema = z.strictObject({
  status: z.number().int().min(200).max(599),
  secrets: secrets.optional(),
  /** The service's id of this message. One that Confetti handled before changes nothing. */
  delivery: z.string().min(1).max(200).optional(),
  /** Repositories the connector lost access to, in every project. */
  disconnect: z.array(repositoryId).max(50_000).optional(),
  pullRequest: pullRequest.optional(),
  /**
   * What to read again once the message is answered. Confetti passes each target to `refresh`, but only when a project
   * has connected the repository: anyone who installs the connector can make the service send messages.
   */
  refresh: z.strictObject({ repositoryId, targets: z.array(z.string().min(1).max(500)).max(20) }).optional()
})
export type ConnectorWebhookResult = z.infer<typeof connectorWebhookResultSchema>

/** What a connector read for one of its `refresh` targets. */
export const connectorRefreshResultSchema = z.strictObject({
  pullRequests: z.array(pullRequest).max(50).optional()
})

/** One page of what a connector's `sync` reads. */
export const connectorSyncResultSchema = z.strictObject({
  pullRequests: z.array(pullRequest).max(50).optional(),
  /** Given back as `cursor` to read the next page. Left out on the last one. */
  next: z.string().min(1).max(500).optional()
})

export type ConnectorRepositoryChanges = NonNullable<z.infer<typeof connectorResultSchema>['repositories']>

/** A repository the project is connected to. */
export interface ConnectorRepository {
  /** At the service itself. */
  id: string
  name: string
  url: string
  connectedAt: string
  /** Null once that account is deleted. */
  connectedBy: string | null
  /** When its pull requests were last read. Null until the first read is done. */
  syncedAt: string | null
  syncFailed: boolean
}

/** What the connector gets with every call for a person. */
export interface ConnectorRequest {
  scope: 'admin' | 'project'
  /** The connector answers in this language. */
  locale: string
  publicUrl: string
  canEdit: boolean
  project: { id: string, key: string, name: string } | null
  user: { id: string, name: string }
  /** Those of this connector in the project, by name. Empty on the admin page. */
  repositories: ConnectorRepository[]
  secrets: Record<string, string>
}

/** Body of the action routes. */
export const connectorActionInputSchema = z.strictObject({ params: params.default({}), values: connectorValuesSchema.default({}) })
export type ConnectorActionInput = z.infer<typeof connectorActionInputSchema>

/** Response of the action routes: never what Confetti saves. */
export const connectorActionResponseSchema = connectorResultSchema.omit({ secrets: true, repositories: true })
export type ConnectorActionResponse = z.infer<typeof connectorActionResponseSchema>

export interface ConnectorSummary {
  id: string
  name: string
  icon: string
  scopes: ConnectorRequest['scope'][]
}

/** Response of the page routes. */
export interface ConnectorPageResponse extends ConnectorPage {
  name: string
  canEdit: boolean
}
