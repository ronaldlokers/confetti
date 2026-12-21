import type { CustomFieldType } from '#shared/constants/project'

/** One icon per custom field type, wherever a field's type shows. */
export const CUSTOM_FIELD_TYPE_ICONS: Record<CustomFieldType, string> = {
  text: 'i-tabler-letter-case',
  number: 'i-tabler-hash',
  url: 'i-tabler-link',
  currency: 'i-tabler-coin',
  date: 'i-tabler-calendar',
  checkbox: 'i-tabler-square-check',
  single_select: 'i-tabler-circle-chevron-down'
}

/** Every currency code the API accepts, labelled like "EUR, Euro (€)"; the symbol is left out where it is the code. */
export function currencyChoices(locale: string) {
  const names = new Intl.DisplayNames([locale], { type: 'currency' })
  return Intl.supportedValuesOf('currency').map((code) => {
    const symbol = new Intl.NumberFormat(locale, { style: 'currency', currency: code, currencyDisplay: 'narrowSymbol' })
      .formatToParts(0).find(part => part.type === 'currency')?.value
    const name = names.of(code)
    return { value: code, label: `${code}, ${name}${symbol && symbol !== code ? ` (${symbol})` : ''}` }
  })
}
