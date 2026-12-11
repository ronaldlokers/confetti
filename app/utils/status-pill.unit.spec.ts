import { describe, expect, test } from 'vitest'

import { statusColor } from './status-pill'

describe('statusColor', () => {
  test('uses the design colours: orange for in progress, purple for done', () => {
    expect([statusColor('todo'), statusColor('in_progress'), statusColor('done')])
      .toEqual(['neutral', 'warning', 'primary'])
  })
})
