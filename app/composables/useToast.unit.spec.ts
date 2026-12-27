import { describe, expect, test, vi } from 'vitest'

import { useToast } from './useToast'

const add = vi.hoisted(() => vi.fn())
vi.mock('@nuxt/ui/composables/useToast', () => ({ useToast: () => ({ add }) }))

describe('useToast', () => {
  test.each([
    ['success', 'i-tabler-circle-check'],
    ['warning', 'i-tabler-alert-triangle'],
    ['error', 'i-tabler-alert-circle']
  ] as const)('a %s toast gets an icon', (color, icon) => {
    useToast().add({ title: 'x', color })
    expect(add).toHaveBeenLastCalledWith({ title: 'x', color, icon })
  })

  test('an icon the caller gives wins', () => {
    useToast().add({ title: 'x', color: 'error', icon: 'i-tabler-x' })
    expect(add).toHaveBeenLastCalledWith({ title: 'x', color: 'error', icon: 'i-tabler-x' })
  })
})
