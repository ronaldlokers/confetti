import { randomUUID } from 'node:crypto'

import { and, eq } from 'drizzle-orm'
import type { RequestEvent } from 'nuxt/server'
import { expect, test, vi } from 'vitest'

import { useDatabase } from '#server/database'
import { user } from '#server/database/schema/auth'
import { card } from '#server/database/schema/card'
import { idempotencyKey } from '#server/database/schema/idempotency-key'
import { projectMember } from '#server/database/schema/project-member'
import { createEpic } from '#server/services/cards/create-card'
import { createProject } from '#server/services/projects/create-project'
import { ProjectForbiddenError } from '#server/services/projects/project-access'
import { inRollbackTransaction, type DatabaseTransaction } from '~~/test/helpers/database'
import { uniquePrefix } from '~~/test/helpers/prefix'
import { createOnce } from './create-once'

vi.mock('#server/database', async original => ({ ...await original<object>(), useDatabase: vi.fn() }))

async function seed(tx: DatabaseTransaction) {
  vi.mocked(useDatabase).mockReturnValue(tx as never)
  const [ownerId, memberId] = [randomUUID(), randomUUID()]
  await tx.insert(user).values([ownerId, memberId].map(id => ({ id, name: 'Person', email: `${id}@example.com` })))
  const project = await createProject(tx, ownerId, { name: 'Retries', prefix: uniquePrefix() })
  await tx.insert(projectMember).values({ projectId: project.id, userId: memberId, role: 'member' })

  const send = (key: string | undefined, title: string, userId = ownerId, path = '/epics') => createOnce(
    { req: new Request('http://localhost', { headers: key === undefined ? {} : { 'idempotency-key': key } }), url: new URL(path, 'http://localhost') } as RequestEvent,
    userId, { id: project.id }, { title },
    async database => ({ key: (await createEpic(database, userId, project.id, { title, description: null })).key })
  )
  const count = () => tx.$count(card, eq(card.projectId, project.id))
  return { ownerId, memberId, projectId: project.id, send, count }
}

test('a retry gets the first response and creates nothing; without a key every call creates', async () => {
  await inRollbackTransaction(async (tx) => {
    const { projectId, send, count } = await seed(tx)
    const first = await send('a', 'One')
    expect(await send('a', 'One')).toEqual(first)
    expect(await count()).toBe(1)

    // Also once the item is gone.
    await tx.delete(card).where(eq(card.projectId, projectId))
    expect(await send('a', 'One')).toEqual(first)
    expect(await count()).toBe(0)

    await send(undefined, 'One')
    await send(undefined, 'One')
    expect(await count()).toBe(2)
  })
})

test('a key belongs to one request of one person', async () => {
  await inRollbackTransaction(async (tx) => {
    const { memberId, send, count } = await seed(tx)
    const first = await send('a', 'One')
    await expect(send('a', 'Two')).rejects.toMatchObject({ statusCode: 409 })
    await expect(send('a', 'One', undefined, '/other')).rejects.toMatchObject({ statusCode: 409 })
    expect(await count()).toBe(1)
    expect(await send('a', 'One', memberId)).not.toEqual(first)
    expect(await count()).toBe(2)
  })
})

test('a key expires after 24 hours', async () => {
  await inRollbackTransaction(async (tx) => {
    const { ownerId, send, count } = await seed(tx)
    const age = (hours: number) => tx.update(idempotencyKey).set({ createdAt: new Date(Date.now() - hours * 3_600_000) }).where(eq(idempotencyKey.userId, ownerId))
    await send('a', 'One')
    await age(23)
    await send('a', 'One')
    expect(await count()).toBe(1)
    await age(25)
    await send('a', 'Two')
    expect(await count()).toBe(2)
  })
})

test('a refused request leaves its key unused', async () => {
  await inRollbackTransaction(async (tx) => {
    const { ownerId, send, count } = await seed(tx)
    await expect(send('a', '')).rejects.toThrow()
    expect(await tx.$count(idempotencyKey, eq(idempotencyKey.userId, ownerId))).toBe(0)
    await send('a', 'Corrected')
    expect(await count()).toBe(1)
  })
})

test('a retry needs write access to the project still', async () => {
  await inRollbackTransaction(async (tx) => {
    const { memberId, projectId, send } = await seed(tx)
    await send('a', 'One', memberId)
    await send('b', 'One', memberId, '/api/v1/cards/CF-1/tasks')
    const membership = and(eq(projectMember.projectId, projectId), eq(projectMember.userId, memberId))
    await tx.update(projectMember).set({ role: 'viewer' }).where(membership)
    await expect(send('a', 'One', memberId)).rejects.toBeInstanceOf(ProjectForbiddenError)
    await tx.delete(projectMember).where(membership)
    await expect(send('a', 'One', memberId)).rejects.toMatchObject({ statusCode: 404, message: 'Project not found' })
    await expect(send('b', 'One', memberId, '/api/v1/cards/CF-1/tasks')).rejects.toMatchObject({ statusCode: 404, message: 'Card not found' })
  })
})

test.each(['', 'two words', 'x'.repeat(256)])('refuses the key "%s"', async (key) => {
  await inRollbackTransaction(async (tx) => {
    const { send, count } = await seed(tx)
    await expect(send(key, 'One')).rejects.toMatchObject({ statusCode: 400 })
    expect(await count()).toBe(0)
  })
})
