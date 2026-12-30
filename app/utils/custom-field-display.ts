import type { BoardCardField } from '#shared/contracts/custom-field'

/** A custom field value as short text: a link by its host, amounts and dates in the reader's format. Not for checkboxes. */
export function fieldValueText(field: BoardCardField, locale: string) {
  const value = String(field.value)
  switch (field.type) {
    case 'url':
      try {
        return new URL(value).hostname.replace(/^www\./, '')
      } catch {
        return value
      }
    case 'currency': return formatCurrency(value, locale, field.currency!)
    case 'date': return formatDate(value, locale, 'UTC')
    default: return value
  }
}
