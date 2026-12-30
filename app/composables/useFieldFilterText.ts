import type { CustomFieldFilter } from '#shared/contracts/card'
import type { CustomFieldResponse } from '#shared/contracts/custom-field'

/** A field's set filters as words: the menu row's summary and the chips above the cards. */
export function useFieldFilterText() {
  const { t, locale } = useI18n()
  const show = (field: CustomFieldResponse, value: string) => {
    switch (fieldKind(field)) {
      case 'currency': return formatCurrency(value, locale.value, field.currency!)
      case 'date': return formatDate(value, locale.value, 'UTC')
      case 'number': return new Intl.NumberFormat(locale.value, { maximumFractionDigits: 20 }).format(Number(value))
      case 'single_select': return field.options.find(option => option.id === value)?.name ?? ''
      case 'checkbox': return t(value === 'true' ? 'cards.customFields.yes' : 'cards.customFields.no')
      default: return `“${value}”`
    }
  }
  /** Both ends of a range in one: "≥ 5", "≤ 9" or "5 – 9". */
  const range = (field: CustomFieldResponse, filters: CustomFieldFilter[]) => {
    const from = filters.find(filter => filter.op === 'gte')
    const to = filters.find(filter => filter.op === 'lte')
    if (from && to) return `${show(field, from.value)} – ${show(field, to.value)}`
    return from ? `≥ ${show(field, from.value)}` : `≤ ${show(field, to!.value)}`
  }
  const isRange = (filters: CustomFieldFilter[]) => filters[0]?.op === 'gte' || filters[0]?.op === 'lte'
  const summary = (field: CustomFieldResponse, filters: CustomFieldFilter[]) =>
    isRange(filters) ? range(field, filters) : filters.map(filter => show(field, filter.value)).join(', ')
  /** One chip per value, a range being one; `keep` is what stays of the field's filters once the chip is removed. */
  const chips = (field: CustomFieldResponse, filters: CustomFieldFilter[]) => {
    if (!filters.length) return []
    if (isRange(filters)) {
      const text = range(field, filters)
      const both = filters.length > 1 && filters.some(filter => filter.op === 'gte') && filters.some(filter => filter.op === 'lte')
      const name = fieldKind(field) === 'date' || both ? `${field.name}: ${text}` : `${field.name} ${text}`
      return [{ key: `field-${field.id}`, name, keep: [] as CustomFieldFilter[] }]
    }
    return filters.map((filter, index) => ({
      key: `field-${field.id}-${filter.value}`,
      name: filter.op === 'contains'
        ? t('cards.filters.fieldContainsChip', { name: field.name, value: filter.value })
        : `${field.name}: ${show(field, filter.value)}`,
      keep: filters.filter((_, other) => other !== index)
    }))
  }
  return { summary, chips }
}
