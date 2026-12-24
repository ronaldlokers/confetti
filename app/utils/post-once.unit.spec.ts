import { expect, test, vi } from 'vitest'

import { postOnce } from './post-once'

const failure = (statusCode?: number) => Object.assign(new Error('Failed'), { statusCode })

test('only a request without a real answer keeps its key', async () => {
  const fetch = vi.fn()
  const send = (title = 'One', url = '/cards') => postOnce(url, { title }, fetch as never).catch(() => undefined)
  const lastKey = () => fetch.mock.lastCall![1].headers['idempotency-key']

  fetch.mockRejectedValueOnce(failure())
  await send()
  const first = lastKey()
  expect(first).toMatch(/^[\da-f]{32}$/)

  // Another body or address is another request.
  fetch.mockResolvedValue({})
  await send('Two')
  expect(lastKey()).not.toBe(first)
  await send('One', '/epics')
  expect(lastKey()).not.toBe(first)

  fetch.mockRejectedValueOnce(failure(503))
  await send()
  expect(lastKey()).toBe(first)
  await send()
  expect(lastKey()).toBe(first)

  // Answered: the same input now creates another one.
  fetch.mockRejectedValueOnce(failure(422))
  await send()
  const refused = lastKey()
  expect(refused).not.toBe(first)
  await send()
  expect(lastKey()).not.toBe(refused)
})
