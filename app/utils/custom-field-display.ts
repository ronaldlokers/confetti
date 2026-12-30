import type { BoardCardField, RangeValue } from '#shared/contracts/custom-field'
import { formatCurrency } from './currency-input'
import { formatDate } from './format-date'

type Translate = (key: string, params: Record<string, string>) => string

/** A range as short text: "1 May 2027 – 3 Jun 2027", "From 1 May 2027", "≥ €5". */
export function rangeText({ from, to }: RangeValue, field: Pick<BoardCardField, 'rangeOf' | 'currency'>, locale: string, t: Translate) {
  const show = (end: string | number) => {
    if (field.rangeOf === 'date') return formatDate(String(end), locale, 'UTC')
    if (field.rangeOf === 'currency') return formatCurrency(String(end), locale, field.currency!)
    return String(end)
  }
  if (from !== null && to !== null) return `${show(from)} – ${show(to)}`
  const date = field.rangeOf === 'date'
  if (from !== null) return date ? t('cards.customFields.rangeSince', { value: show(from) }) : `≥ ${show(from)}`
  return date ? t('cards.customFields.rangeUntil', { value: show(to!) }) : `≤ ${show(to!)}`
}

/** A custom field value as short text: a link by its host, amounts and dates in the reader's format. Not for checkboxes. */
export function fieldValueText(field: BoardCardField, locale: string, t: Translate) {
  if (field.type === 'range') return rangeText(field.value as RangeValue, field, locale, t)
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
