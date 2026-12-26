import { eq, inArray } from 'drizzle-orm'
import { describe, expect, test } from 'vitest'

import { adminRoleEvent } from '#server/database/schema/admin-role-event'
import { session, user } from '#server/database/schema/auth'
import { AdminError, listUsers, makeAdminByEmail, promoteFirstUser, setAdmin } from '#server/services/admin/administrators'
import { auth } from '~~/lib/auth'
import { database, inRollbackTransaction, type DatabaseTransaction } from '~~/test/helpers/database'

const person = (id: string, isAdmin = false) => ({ id, name: id, email: `${id}@example.test`, isAdmin })

// The service opens its own transactions; inside the test's one they are savepoints.
async function withPeople(assertions: (transaction: DatabaseTransaction) => Promise<void>) {
  await inRollbackTransaction(async (transaction) => {
    await transaction.update(user).set({ isAdmin: false })
    await transaction.insert(user).values([person('ada', true), person('bo')])
    await assertions(transaction)
  })
}

const events = (transaction: DatabaseTransaction) => transaction
  .select({ userId: adminRoleEvent.userId, actorId: adminRoleEvent.actorId, granted: adminRoleEvent.granted })
  .from(adminRoleEvent).where(inArray(adminRoleEvent.userId, ['ada', 'bo']))

describe('administrators', () => {
  test('only the first sign-up becomes administrator, and nobody can ask for it', async () => {
    const signUp = (name: string, extra = {}) => auth.api.signUpEmail({ body: { name, email: `${name}@admin.example.test`, password: 'correct horse battery', ...extra } })
    const roles = async () => (await database.select({ name: user.name, isAdmin: user.isAdmin }).from(user).orderBy(user.name))
    try {
      expect(await roles()).toEqual([])
      await signUp('first')
      await signUp('second')
      // Better Auth drops the field.
      await signUp('third', { isAdmin: true })
      expect(await roles()).toEqual([{ name: 'first', isAdmin: true }, { name: 'second', isAdmin: false }, { name: 'third', isAdmin: false }])
    } finally {
      await database.delete(user).where(inArray(user.email, ['first', 'second', 'third'].map(name => `${name}@admin.example.test`)))
    }
  })

  test('promotes nobody on an installation that already has accounts', () => withPeople(async (transaction) => {
    await transaction.update(user).set({ isAdmin: false }).where(eq(user.id, 'ada'))
    await promoteFirstUser(transaction, 'bo')
    expect(await events(transaction)).toEqual([])
    expect((await listUsers(transaction)).filter(found => found.isAdmin)).toEqual([])
  }))

  test('records who gave and removed the role, once per change', () => withPeople(async (transaction) => {
    await setAdmin(transaction, 'ada', 'bo', true)
    await setAdmin(transaction, 'ada', 'bo', true)
    await setAdmin(transaction, 'bo', 'ada', false)
    expect(await events(transaction)).toEqual([
      { userId: 'bo', actorId: 'ada', granted: true },
      { userId: 'ada', actorId: 'bo', granted: false }
    ])
  }))

  test('keeps the last administrator and refuses everyone else', () => withPeople(async (transaction) => {
    await expect(setAdmin(transaction, 'ada', 'ada', false)).rejects.toEqual(new AdminError('last_admin'))
    await expect(setAdmin(transaction, 'bo', 'bo', true)).rejects.toEqual(new AdminError('forbidden'))
    await expect(setAdmin(transaction, 'ada', 'nobody', true)).rejects.toEqual(new AdminError('not_found'))
  }))

  test('the server command promotes by email address', () => withPeople(async (transaction) => {
    await makeAdminByEmail(transaction, ' BO@example.test ')
    expect(await events(transaction)).toEqual([{ userId: 'bo', actorId: null, granted: true }])
    await expect(makeAdminByEmail(transaction, 'who@example.test')).rejects.toEqual(new AdminError('not_found'))
  }))

  test('lists people with their last activity', () => withPeople(async (transaction) => {
    const at = new Date('2026-05-02T10:00:00Z')
    await transaction.insert(session).values({ id: 's1', token: 's1', userId: 'bo', expiresAt: at, updatedAt: at })
    const found = (await listUsers(transaction)).filter(row => ['ada', 'bo'].includes(row.id))
    expect(found.map(row => [row.id, row.lastActiveAt])).toEqual([['ada', null], ['bo', at]])
  }))
})
