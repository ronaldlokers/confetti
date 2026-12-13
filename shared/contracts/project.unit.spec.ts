import { randomUUID } from 'node:crypto'

import { describe, expect, test } from 'vitest'

import { createProjectSchema, projectResponseSchema, projectSummaryResponseSchema } from './project'

describe('createProjectSchema', () => {
  test('normalizes valid project input', () => {
    expect(createProjectSchema.parse({ name: ' Confetti ', prefix: ' cf ' })).toEqual({
      name: 'Confetti',
      prefix: 'CF'
    })
  })

  test.each([
    { name: ' ', prefix: 'CF' },
    { name: 'C'.repeat(101), prefix: 'CF' },
    { name: 'Confetti', prefix: 'C' },
    { name: 'Confetti', prefix: '2CF' },
    { name: 'Confetti', prefix: 'CF-1' },
    { name: 'Confetti', prefix: 'ABCDE' }
  ])('rejects invalid project input', (input) => {
    expect(createProjectSchema.safeParse(input).success).toBe(false)
  })

  test('rejects ownership supplied by a client', () => {
    expect(
      createProjectSchema.safeParse({ name: 'Confetti', prefix: 'CF', ownerId: randomUUID() })
        .success
    ).toBe(false)
  })
})

test('defines the public project response', () => {
  const response = projectResponseSchema.parse({
    id: randomUUID(),
    ownerId: randomUUID(),
    name: 'Confetti',
    prefix: 'CF',
    createdAt: '2026-11-19T12:00:00.000Z',
    updatedAt: '2026-11-19T12:00:00.000Z'
  })

  expect(response).toEqual({
    id: expect.any(String),
    name: 'Confetti',
    prefix: 'CF',
    createdAt: '2026-11-19T12:00:00.000Z',
    updatedAt: '2026-11-19T12:00:00.000Z'
  })
})

test('defines the project summary with real counts', () => {
  const summary = {
    id: randomUUID(),
    name: 'Confetti',
    prefix: 'CF',
    boardSectionKey: 'ready',
    mode: 'kanban',
    createdAt: '2026-11-19T12:00:00.000Z',
    updatedAt: '2026-11-19T12:00:00.000Z',
    openIssues: 4,
    inProgressIssues: 1,
    doneIssues: 2,
    epics: 3,
    lastActivityAt: '2026-11-20T12:00:00.000Z',
    inProgressCard: { key: 'CF-7', title: 'Query card events' }
  }

  expect(projectSummaryResponseSchema.parse(summary)).toEqual(summary)
  expect(projectSummaryResponseSchema.safeParse({ ...summary, openIssues: -1 }).success).toBe(false)
  expect(projectSummaryResponseSchema.safeParse({ ...summary, inProgressCard: undefined }).success).toBe(false)
})
