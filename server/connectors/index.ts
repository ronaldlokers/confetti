import { github } from '#server/connectors/github'
import type { ConnectorRepository, ConnectorRequest, ConnectorSummary, ConnectorValues } from '#shared/contracts/connectors'

/** What a connector implements. It gets and returns plain JSON; Confetti checks every answer. See docs/connectors.md. */
export interface Connector extends ConnectorSummary {
  /** What the address of a pull request looks like, shown where a person pastes one. */
  pullRequestExample: string
  /** Returns a ConnectorPage. */
  page: (request: ConnectorRequest) => Promise<unknown>
  /** Returns a ConnectorResult. `state` belongs in the redirect to a service that sends the person back to the callback. */
  action: (request: ConnectorRequest & { action: string, params: Record<string, string>, values: ConnectorValues, state: string }) => Promise<unknown>
  /** Returns a ConnectorResult. Confetti has checked the state and the person's role. */
  callback: (request: ConnectorRequest & { query: Record<string, string> }) => Promise<unknown>
  /** Returns a ConnectorWebhookResult. Anyone can call it, so the connector checks the signature. */
  webhook: (request: { headers: Record<string, string>, body: string, secrets: Record<string, string> }) => Promise<unknown>
  /** Returns a ConnectorRefreshResult: the pull requests that a target of its webhook names, with their checks and review. */
  refresh: (request: { target: string, secrets: Record<string, string> }) => Promise<unknown>
  /**
   * Returns a ConnectorSyncResult: the pull requests of a repository that changed since `since`, and with `open` every
   * open and draft one too. Confetti calls it again with `next` as `cursor` until there is none.
   */
  sync: (request: { repository: { id: string, name: string }, since: string, open: boolean, cursor?: string, secrets: Record<string, string> }) => Promise<unknown>
  /** Returns a ConnectorLinkResult for an address that a person pasted. `repositories` are those of this connector in the project. */
  pullRequest: (request: { url: string, repositories: ConnectorRepository[], secrets: Record<string, string> }) => Promise<unknown>
}

/** The registered connectors. This file is the only one outside a connector's own folder that may name one. */
export const connectors: Connector[] = [github]
