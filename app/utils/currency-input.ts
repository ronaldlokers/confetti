const escape = (symbol: string) => symbol.replace(/[.,\s\u00A0\u202F']/g, '\\$&')

function symbols(locale: string) {
  const parts = new Intl.NumberFormat(locale).formatToParts(1000.5)
  return {
    group: parts.find(part => part.type === 'group')?.value ?? ',',
    decimal: parts.find(part => part.type === 'decimal')?.value ?? '.'
  }
}

/** A typed amount in the UI locale's notation ("62,000.50" in English, "62.000,50" in Dutch) as the API's decimal string ("62000.50"); null when it is not an amount the currency can hold. */
export function parseCurrencyInput(text: string, locale: string, currency: string) {
  const { group, decimal } = symbols(locale)
  const pattern = new RegExp(`^(-?)(\\d{1,3}(?:${escape(group)}\\d{3})+|\\d+)(?:${escape(decimal)}(\\d+))?$`)
  const match = pattern.exec(text.trim())
  if (!match) return null
  const [, sign, whole, fraction = ''] = match
  const digits = whole!.replaceAll(group, '')
  const maxFraction = new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2
  if (digits.length > 13 || fraction.length > maxFraction) return null
  return `${sign}${digits}${fraction ? `.${fraction}` : ''}`
}

/** The API's decimal string as the UI locale writes it for editing: no currency symbol or grouping ("62000,50" in Dutch). */
export function currencyInputValue(value: string, locale: string) {
  return value.replace('.', symbols(locale).decimal)
}

/** Currency formatting in the UI locale; whole amounts drop the decimals ("€62,000"), others keep the currency's ("€62,000.50"). */
export function formatCurrency(value: string, locale: string, currency: string) {
  const whole = /^-?\d+(\.0+)?$/.test(value)
  return new Intl.NumberFormat(locale, { style: 'currency', currency, ...(whole && { minimumFractionDigits: 0, maximumFractionDigits: 0 }) }).format(value as unknown as number)
}
