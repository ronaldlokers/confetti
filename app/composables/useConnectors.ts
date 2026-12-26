import type { ConnectorSummary } from '#shared/contracts/connectors'

/** The connectors with a page in this scope; none when the list cannot be read, so the page around it keeps working. */
export async function useConnectors(scope: ConnectorSummary['scopes'][number]) {
  const { data } = await useFetch<ConnectorSummary[]>('/api/v1/connectors', { key: 'connectors' })
  return computed(() => data.value?.filter(connector => connector.scopes.includes(scope)) ?? [])
}
