import { afterEach, expect, test, vi } from 'vitest'

import { createState, readState } from './connector-state'

const setup = { connectorId: 'acme', scope: 'project' as const, projectId: 'a-project', userId: 'a-person' }

afterEach(() => {
  vi.useRealTimers()
})

test('a state gives back what it was made with', () => {
  expect(readState(createState(setup))).toEqual(setup)
})

test('a changed state is refused', () => {
  const [, signature] = createState(setup).split('.')
  const [otherData] = createState({ ...setup, userId: 'someone-else' }).split('.')
  expect(readState(`${otherData}.${signature}`)).toBeUndefined()
})

test('a state works for one hour', () => {
  vi.useFakeTimers({ now: 0, toFake: ['Date'] })
  const state = createState(setup)
  vi.setSystemTime(59 * 60_000)
  expect(readState(state)).toEqual(setup)
  vi.setSystemTime(61 * 60_000)
  expect(readState(state)).toBeUndefined()
})

test.each(['', '.', 'text', 'a.b', 'a.b.c', `${'x'.repeat(50)}.${'é'.repeat(43)}`])('%j is not a state', (state) => {
  expect(readState(state)).toBeUndefined()
})
