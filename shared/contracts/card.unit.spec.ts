import { randomUUID } from 'node:crypto'

import { describe, expect, test } from 'vitest'

import {
  cardResponseSchema,
  createCardSchema,
  createEpicSchema,
  moveBacklogCardsSchema,
  moveCardSchema,
  updateCardEpicSchema
} from './card'

test('accepts epic content without exposing workflow controls', () => {
  expect(createEpicSchema.parse({ title: ' Launch ', description: '' }))
    .toEqual({ title: 'Launch', description: null })
  expect(createEpicSchema.safeParse({ title: 'Launch', backlogSection: 'ready' }).success).toBe(false)
})

test('accepts only a card key or null for epic membership changes', () => {
  expect(updateCardEpicSchema.parse({ epicKey: 'CF-12' })).toEqual({ epicKey: 'CF-12' })
  expect(updateCardEpicSchema.parse({ epicKey: null })).toEqual({ epicKey: null })
  for (const input of [{}, { epicKey: 'invalid' }, { epicKey: 'CF-2147483648' }, { epicKey: null, status: 'done' }]) {
    expect(updateCardEpicSchema.safeParse(input).success).toBe(false)
  }
})

describe('createCardSchema', () => {
  test('normalizes valid card input', () => {
    expect(createCardSchema.parse({ title: ' Create a card ' })).toEqual({
      title: 'Create a card',
      description: null,
      backlogSection: 'inbox'
    })

    expect(createCardSchema.parse({
      title: 'Document the API',
      description: null,
      backlogSection: 'ready'
    })).toEqual({
      title: 'Document the API',
      description: null,
      backlogSection: 'ready'
    })

    expect(createCardSchema.parse({ title: 'Empty description', description: '' }).description)
      .toBeNull()
  })

  test('preserves Markdown description whitespace', () => {
    const description = '  ## Context\n\nKeep this spacing.  '

    expect(createCardSchema.parse({ title: 'Markdown', description }).description).toBe(description)
  })

  test.each([
    { title: ' ' },
    { title: 'C'.repeat(201) },
    { title: 'Card', description: 'D'.repeat(10_001) },
    { title: 'Card', backlogSection: '' },
    { title: 'Card', backlogSection: 'x'.repeat(37) },
    { title: 'Card', status: ' ' },
    { title: 'Card', labelIds: ['bug'] },
    { title: 'Card', number: 42 },
    { title: 'Card', rank: 1 },
    { title: 'Card', projectId: randomUUID() }
  ])('rejects invalid or server-controlled card input', (input) => {
    expect(createCardSchema.safeParse(input).success).toBe(false)
  })
})

describe('moveCardSchema', () => {
  test('accepts a section and relative position', () => {
    expect(moveCardSchema.parse({
      backlogSection: 'refined',
      beforeCardKey: 'CF-12'
    })).toEqual({
      backlogSection: 'refined',
      beforeCardKey: 'CF-12'
    })
    expect(moveCardSchema.parse({
      backlogSection: 'ready',
      beforeCardKey: null
    }).beforeCardKey).toBeNull()
  })

  test.each([
    { backlogSection: '', beforeCardKey: null },
    { backlogSection: 'x'.repeat(37), beforeCardKey: null },
    { backlogSection: 'ready' },
    { backlogSection: 'ready', beforeCardKey: 'invalid' },
    { backlogSection: 'ready', beforeCardKey: null, rank: 1 }
  ])('rejects invalid or server-controlled movement input', (input) => {
    expect(moveCardSchema.safeParse(input).success).toBe(false)
  })
})

describe('moveBacklogCardsSchema', () => {
  test('accepts ordered card keys between backlog sections', () => {
    expect(moveBacklogCardsSchema.parse({
      fromSection: 'refined',
      toSection: 'ready',
      cardKeys: ['CF-12', 'CF-13']
    })).toEqual({
      fromSection: 'refined',
      toSection: 'ready',
      cardKeys: ['CF-12', 'CF-13']
    })
  })

  test.each([
    { fromSection: '', toSection: 'ready', cardKeys: ['CF-12'] },
    { fromSection: 'refined', toSection: 'x'.repeat(37), cardKeys: ['CF-12'] },
    { fromSection: 'refined', toSection: 'ready', cardKeys: [] },
    { fromSection: 'refined', toSection: 'ready', cardKeys: ['invalid'] },
    { fromSection: 'refined', toSection: 'ready', cardKeys: ['CF-12', 'CF-12'] },
    { fromSection: 'refined', toSection: 'ready', cardKeys: ['CF-12'], rank: 1 }
  ])('rejects invalid bulk movement input', (input) => {
    expect(moveBacklogCardsSchema.safeParse(input).success).toBe(false)
  })
})

test('defines the public card response', () => {
  const statusId = randomUUID()
  const response = cardResponseSchema.parse({
    id: randomUUID(),
    projectId: randomUUID(),
    number: 42,
    key: 'CF-42',
    title: 'Create a card',
    description: null,
    backlogSection: 'inbox',
    status: 'todo',
    statusId,
    statusName: 'To Do',
    rank: 1,
    createdAt: '2026-12-03T12:00:00.000Z',
    updatedAt: '2026-12-03T12:00:00.000Z'
  })

  expect(response).toEqual({
    id: expect.any(String),
    key: 'CF-42',
    type: 'issue',
    parentCardId: null,
    parentCardKey: null,
    title: 'Create a card',
    description: null,
    backlogSection: 'inbox',
    status: 'todo',
    statusId,
    statusName: 'To Do',
    rank: 1,
    createdAt: '2026-12-03T12:00:00.000Z',
    updatedAt: '2026-12-03T12:00:00.000Z'
  })
})

test.each([
  { key: 'C-1', rank: 1 },
  { key: 'cf-1', rank: 1 },
  { key: 'CF-0', rank: 1 },
  { key: 'CF-1', rank: 0 }
])('rejects an invalid public card response', ({ key, rank }) => {
  expect(cardResponseSchema.safeParse({
    id: randomUUID(),
    key,
    title: 'Create a card',
    description: null,
    backlogSection: 'inbox',
    status: 'todo',
    rank,
    createdAt: '2026-12-03T12:00:00.000Z',
    updatedAt: '2026-12-03T12:00:00.000Z'
  }).success).toBe(false)
})
