import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto'
import { env } from 'node:process'

import { and, eq } from 'drizzle-orm'

import type { Database } from '#server/database'
import { connectorSecret } from '#server/database/schema/connector-secret'

// Encrypted with a key derived from the auth secret, so a database dump alone does not give them out.
function cipherKey() {
  const secret = env.CONFETTI_AUTH_SECRET
  if (!secret) throw new Error('CONFETTI_AUTH_SECRET is required')
  return Buffer.from(hkdfSync('sha256', secret, '', 'confetti connector secrets', 32))
}

// Ties a value to its row: moved to another connector or name it no longer decrypts.
const rowData = (connectorId: string, name: string) => Buffer.from(JSON.stringify([connectorId, name]))

function encrypt(connectorId: string, name: string, value: string) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', cipherKey(), iv).setAAD(rowData(connectorId, name))
  const body = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url')
}

function decrypt(connectorId: string, name: string, stored: string) {
  const data = Buffer.from(stored, 'base64url')
  const decipher = createDecipheriv('aes-256-gcm', cipherKey(), data.subarray(0, 12), { authTagLength: 16 })
    .setAAD(rowData(connectorId, name)).setAuthTag(data.subarray(12, 28))
  return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString('utf8')
}

/** The secrets of a connector. One that no longer decrypts, because CONFETTI_AUTH_SECRET changed, is left out. */
export async function readSecrets(database: Pick<Database, 'select'>, connectorId: string) {
  const rows = await database.select().from(connectorSecret).where(eq(connectorSecret.connectorId, connectorId))
  const secrets: Record<string, string> = {}
  for (const { name, value } of rows) {
    try {
      secrets[name] = decrypt(connectorId, name, value)
    } catch {
      console.warn(`The secret ${name} of connector ${connectorId} cannot be decrypted. Was CONFETTI_AUTH_SECRET changed?`)
    }
  }
  return secrets
}

/** Saves these secrets and leaves the others alone; null deletes one. */
export async function saveSecrets(database: Pick<Database, 'transaction'>, connectorId: string, changes: Record<string, string | null>) {
  await database.transaction(async (transaction) => {
    for (const [name, plain] of Object.entries(changes)) {
      if (plain === null) {
        await transaction.delete(connectorSecret).where(and(eq(connectorSecret.connectorId, connectorId), eq(connectorSecret.name, name)))
        continue
      }
      const value = encrypt(connectorId, name, plain)
      await transaction.insert(connectorSecret).values({ connectorId, name, value })
        .onConflictDoUpdate({ target: [connectorSecret.connectorId, connectorSecret.name], set: { value, updatedAt: new Date() } })
    }
  })
}
