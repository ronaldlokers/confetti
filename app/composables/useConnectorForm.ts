import type { InjectionKey } from 'vue'
import type { ConnectorButton, ConnectorNode, ConnectorValues } from '#shared/contracts/connectors'

type ConnectorSelect = Extract<ConnectorNode, { type: 'select' }>

/** What the nodes of a page, or of one dialog, write to. */
export type ConnectorForm = {
  values: ConnectorValues
  /** The person may only read. */
  disabled: boolean
  /** The button or select whose action runs. */
  running: ConnectorNode | undefined
  press: (button: ConnectorButton) => void
  pick: (select: ConnectorSelect) => void
}

export const CONNECTOR_FORM_KEY: InjectionKey<ConnectorForm> = Symbol('connector-form')

/** The values the fields start with. A dialog has its own. */
export function connectorFieldValues(nodes: ConnectorNode[]): ConnectorValues {
  return Object.assign({}, ...nodes.map((node): ConnectorValues => {
    switch (node.type) {
      case 'textField': return { [node.name]: node.value ?? '' }
      case 'select': return { [node.name]: node.value ?? node.options[0]?.value ?? '' }
      case 'checkboxList': return { [node.name]: node.options.filter(option => option.checked).map(option => option.value) }
      case 'stack':
      case 'row': return connectorFieldValues(node.children)
      default: return {}
    }
  }))
}
