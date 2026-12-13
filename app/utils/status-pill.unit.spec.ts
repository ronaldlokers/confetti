import { describe, expect, test } from 'vitest'

import { statusColor } from './status-pill'

describe('statusColor', () => {
  test('maps progress to info and completion to success', () => {
    expect([statusColor('todo'), statusColor('in_progress'), statusColor('done')])
      .toEqual(['neutral', 'info', 'success'])
  })
})
