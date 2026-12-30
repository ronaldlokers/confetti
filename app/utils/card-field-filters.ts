import { customFieldFilterSchema, type CustomFieldFilter } from '#shared/contracts/card'
import { currencyAmountSchema, customFieldValueSchemas, type CustomFieldResponse } from '#shared/contracts/custom-field'
import { fieldKind } from './custom-field-type'

const OPS: Record<CustomFieldResponse['type'], CustomFieldFilter['op'][]> = {
  text: ['contains'], number: ['gte', 'lte'], currency: ['gte', 'lte'], date: ['gte', 'lte'], checkbox: ['is'], single_select: ['is'], range: ['gte', 'lte'], url: []
}

/** Whether the API accepts this value for the field: a hand-edited URL must not turn the whole filter into a 400. */
export function isFieldFilterValue(field: CustomFieldResponse, value: string) {
  switch (fieldKind(field)) {
    case 'text': return !!value.trim()
    case 'number':
    case 'currency': return currencyAmountSchema.safeParse(value).success
    case 'date': return customFieldValueSchemas.date.safeParse(value).success
    case 'checkbox': return value === 'true' || value === 'false'
    case 'single_select': return field.options.some(option => option.id === value)
    default: return false
  }
}

/**
 * The `?field=` entries of a URL that filter something. Until the project's fields are known (`fields` undefined)
 * every well-formed one counts; after that, only those of an active field, with an operator and value it takes.
 */
export function parseFieldFilters(entries: string[], fields?: CustomFieldResponse[]) {
  return entries.flatMap((entry) => {
    const filter = customFieldFilterSchema.safeParse(entry).data
    if (!filter) return []
    if (!fields) return [filter]
    const field = fields.find(item => item.id === filter.fieldId && !item.archived)
    return field && OPS[field.type].includes(filter.op) && isFieldFilterValue(field, filter.value) ? [filter] : []
  })
}

export const fieldFilterEntry = ({ fieldId, op, value }: CustomFieldFilter) => `${fieldId}:${op}:${value}`
