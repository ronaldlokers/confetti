import { eq } from 'drizzle-orm'
import { afterEach, describe, expect, test, vi } from 'vitest'

import { connectorSecret } from '#server/database/schema/connector-secret'
import { readSecrets, saveSecrets } from '#server/services/connectors/secrets'
import { inRollbackTransaction, type DatabaseTransaction } from '~~/test/helpers/database'

afterEach(() => vi.unstubAllEnvs())

const stored = async (transaction: DatabaseTransaction, connectorId: string) =>
  (await transaction.select().from(connectorSecret).where(eq(connectorSecret.connectorId, connectorId))).map(row => row.value)

describe('connector secrets', () => {
  test('come back as they were saved, and null deletes one', () => inRollbackTransaction(async (transaction) => {
    await saveSecrets(transaction, 'one', { key: 'private ✓', id: '1', empty: '' })
    expect(await readSecrets(transaction, 'one')).toEqual({ key: 'private ✓', id: '1', empty: '' })
    await saveSecrets(transaction, 'one', { key: 'changed', id: null })
    expect(await readSecrets(transaction, 'one')).toEqual({ key: 'changed', empty: '' })
  }))

  test('are stored encrypted, differently every time', () => inRollbackTransaction(async (transaction) => {
    await saveSecrets(transaction, 'one', { key: 'plaintext' })
    const [first] = await stored(transaction, 'one')
    await saveSecrets(transaction, 'one', { key: 'plaintext' })
    const [second] = await stored(transaction, 'one')
    for (const value of [first!, second!]) {
      expect(value).not.toContain('plaintext')
      expect(value).not.toContain(Buffer.from('plaintext').toString('base64url'))
    }
    expect(second).not.toBe(first)
  }))

  test('belong to one connector, also when a row is moved', () => inRollbackTransaction(async (transaction) => {
    await saveSecrets(transaction, 'one', { key: 'a' })
    expect(await readSecrets(transaction, 'two')).toEqual({})
    await transaction.update(connectorSecret).set({ connectorId: 'two' })
    expect(await readSecrets(transaction, 'two')).toEqual({})
  }))

  test('read as absent after the auth secret changed', () => inRollbackTransaction(async (transaction) => {
    await saveSecrets(transaction, 'one', { key: 'a' })
    vi.stubEnv('CONFETTI_AUTH_SECRET', 'another-secret-that-is-at-least-32-characters')
    expect(await readSecrets(transaction, 'one')).toEqual({})
  }))
})
