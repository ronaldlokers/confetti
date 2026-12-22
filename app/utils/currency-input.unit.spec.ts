import { describe, expect, test } from 'vitest'

import { currencyInputValue, formatCurrency, parseCurrencyInput } from './currency-input'

describe('parseCurrencyInput', () => {
  test.each([
    ['en', '62,000.50', '62000.50'],
    ['en', '62000.50', '62000.50'],
    ['en', ' 62000 ', '62000'],
    ['en', '-5.5', '-5.5'],
    ['en', '0', '0'],
    ['nl', '62.000,50', '62000.50'],
    ['nl', '62000,50', '62000.50'],
    ['nl', '62.000', '62000']
  ])('%s reads %s as %s', (locale, text, expected) => {
    expect(parseCurrencyInput(text, locale, 'EUR')).toBe(expected)
  })

  test.each([
    ['en', '62k'], ['en', ''], ['en', '1.234,5'], ['en', '62,00'], ['en', '1.005'], ['en', '€5'],
    ['nl', '62000.50'], ['nl', '62,000,50'],
    ['en', '12345678901234']
  ])('%s rejects %s', (locale, text) => {
    expect(parseCurrencyInput(text, locale, 'EUR')).toBeNull()
  })

  test('caps decimals at what the currency holds', () => {
    expect(parseCurrencyInput('5.5', 'en', 'JPY')).toBeNull()
    expect(parseCurrencyInput('5', 'en', 'JPY')).toBe('5')
    expect(parseCurrencyInput('5.123', 'en', 'KWD')).toBe('5.123')
  })
})

describe('formatCurrency', () => {
  test('drops decimals for whole amounts and keeps them otherwise', () => {
    expect(formatCurrency('62000', 'en', 'EUR')).toBe('€62,000')
    expect(formatCurrency('62000.00', 'en', 'EUR')).toBe('€62,000')
    expect(formatCurrency('62000.50', 'en', 'EUR')).toBe('€62,000.50')
    expect(formatCurrency('62000.5', 'en', 'EUR')).toBe('€62,000.50')
  })

  test('uses the UI locale', () => {
    expect(formatCurrency('62000.50', 'nl', 'EUR').replace(/\s/g, ' ')).toBe('€ 62.000,50')
  })

  test('keeps every digit of a long amount', () => {
    expect(formatCurrency('1234567890123.45', 'en', 'USD')).toBe('$1,234,567,890,123.45')
  })
})

test('currencyInputValue writes the decimal in the locale', () => {
  expect(currencyInputValue('62000.50', 'en')).toBe('62000.50')
  expect(currencyInputValue('62000.50', 'nl')).toBe('62000,50')
})
