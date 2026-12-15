import { expect, test } from 'vitest'

import { COMMENT_BODY_MAX_LENGTH } from '../constants/card'
import { createCommentSchema } from './comment'

test('accepts Markdown up to the maximum length', () => {
  expect(createCommentSchema.safeParse({ body: '**Done**' }).success).toBe(true)
  expect(createCommentSchema.safeParse({ body: 'x'.repeat(COMMENT_BODY_MAX_LENGTH) }).success).toBe(true)
})

test('rejects blank, too long, missing or extra input', () => {
  for (const input of [
    { body: '' },
    { body: ' \n\t' },
    { body: 'x'.repeat(COMMENT_BODY_MAX_LENGTH + 1) },
    {},
    { body: 'Hi', authorId: 'someone' }
  ]) {
    expect(createCommentSchema.safeParse(input).success).toBe(false)
  }
})
