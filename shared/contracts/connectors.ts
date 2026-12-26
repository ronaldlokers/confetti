import { z } from 'zod'

// Everything a connector gets and returns is plain JSON, so one could later run outside Confetti. See docs/connectors.md.

export const CONNECTOR_TONES = ['neutral', 'primary', 'success', 'warning', 'error'] as const

/** The icons a connector may draw, besides its own. */
export const CONNECTOR_ICONS = [
  'i-tabler-alert-triangle', 'i-tabler-ban', 'i-tabler-check', 'i-tabler-circle-check', 'i-tabler-clock', 'i-tabler-external-link',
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
  z.strictObject({ type: z.literal('text'), text, tone }),
  z.strictObject({ type: z.literal('icon'), name: icon, tone }),
  z.strictObject({ type: z.literal('badge'), text, tone }),
  z.strictObject({ type: z.literal('link'), text, href: z.union([httpsUrl, internalPath]) }),
  z.strictObject({ type: z.literal('notice'), text, tone }),
  z.strictObject({ type: z.literal('emptyState'), title: text, text: text.optional(), icon: icon.optional() }),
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
  z.strictObject({
    type: z.literal('button'),
    text,
    action: connectorActionNameSchema,
    params: params.optional(),
    tone,
    icon: icon.optional(),
    disabled: z.boolean().optional(),
    confirm: z.strictObject({ title: text, text, button: text }).optional(),
    dialog: z.strictObject({ title: text, text: text.optional(), children: nodes, button: text }).optional()
  }).refine(button => !(button.confirm && button.dialog), 'A button has a confirmation or a dialog, not both')
])))

function childrenOf(node: ConnectorNode) {
  if (node.type === 'button') return node.dialog?.children ?? []
  return 'children' in node ? node.children : []
}

/** The page a connector returns. `ownIcon` is allowed besides the fixed set. */
export const connectorPageSchema = (ownIcon: string) => z.strictObject({ description: text.optional(), children: nodes }).superRefine((page, context) => {
  const icons = new Set([...CONNECTOR_ICONS, ownIcon])
  let count = 0
  for (let level = 1, current = page.children; current.length; level++, current = current.flatMap(childrenOf)) {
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

const secrets = z.record(z.string().min(1).max(100), z.string().max(20_000).nullable())

/** What an action and a callback answer. */
export const connectorResultSchema = z.strictObject({
  /** Secrets to save; null deletes one. */
  secrets: secrets.optional(),
  redirect: redirect.optional(),
  /** Shown to the person. */
  error: text.min(1).optional()
})

export const connectorWebhookResultSchema = z.strictObject({
  status: z.number().int().min(200).max(599),
  secrets: secrets.optional()
})

/** What the connector gets with every call for a person. */
export interface ConnectorRequest {
  scope: 'admin' | 'project'
  /** The connector answers in this language. */
  locale: string
  publicUrl: string
  canEdit: boolean
  project: { id: string, key: string, name: string } | null
  user: { name: string }
  secrets: Record<string, string>
}

/** Body of the action routes. */
export const connectorActionInputSchema = z.strictObject({ params: params.default({}), values: connectorValuesSchema.default({}) })
export type ConnectorActionInput = z.infer<typeof connectorActionInputSchema>

/** Response of the action routes: never the secrets. */
export const connectorActionResponseSchema = connectorResultSchema.omit({ secrets: true })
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
