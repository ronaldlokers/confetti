import { randomUUID } from 'node:crypto'

import { expect, test } from 'vitest'

import { user } from '#server/database/schema/auth'
import { card } from '#server/database/schema/card'
import { project } from '#server/database/schema/project'
import { projectMember } from '#server/database/schema/project-member'
import { getProject } from './get-project'
import { createDefaultSections } from '#server/services/projects/sections'
import { inRollbackTransaction } from '~~/test/helpers/database'
import { syncProjectOwners } from '~~/test/helpers/project-owners'
import { statusIdOf } from '~~/test/helpers/status'

test('gets a project only for its owner', async () => {
  await inRollbackTransaction(async (transaction) => {
    const ownerId = randomUUID()
    const otherOwnerId = randomUUID()

    await transaction.insert(user).values([
      { id: ownerId, name: 'Owner', email: `${ownerId}@example.com` },
      { id: otherOwnerId, name: 'Other owner', email: `${otherOwnerId}@example.com` }
    ])
    const [created] = await transaction
      .insert(project)
      .values({ ownerId, name: 'Confetti', prefix: 'CF' })
      .returning()
    await syncProjectOwners(transaction)

    if (!created) {
      throw new Error('Project was not returned after creation')
    }

    await createDefaultSections(transaction, created.id)

    await expect(getProject(transaction, created.id, ownerId)).resolves.toMatchObject({
      id: created.id,
      ownerId
    })
    await expect(getProject(transaction, created.id, ownerId)).resolves.toMatchObject({ role: 'owner' })
    await expect(getProject(transaction, created.id, otherOwnerId)).resolves.toBeUndefined()
    await transaction.insert(projectMember).values({ projectId: created.id, userId: otherOwnerId, role: 'member' })
    await expect(getProject(transaction, created.id, otherOwnerId)).resolves.toMatchObject({ role: 'member' })
  })
})

test('counts open, in progress and done issues of the project only', async () => {
  await inRollbackTransaction(async (transaction) => {
    const ownerId = randomUUID()

    await transaction.insert(user).values({ id: ownerId, name: 'Owner', email: `${ownerId}@example.com` })
    const [created, other] = await transaction.insert(project).values([
      { ownerId, name: 'Confetti', prefix: 'CF' },
      { ownerId, name: 'Other', prefix: 'OT' }
    ]).returning()
    await syncProjectOwners(transaction)
    await createDefaultSections(transaction, created!.id)
    await createDefaultSections(transaction, other!.id)
    const [inProgress, done] = [await statusIdOf(transaction, created!.id, 'in_progress'), await statusIdOf(transaction, created!.id, 'done')]
    const rows = [
      { type: 'epic' },
      { type: 'issue' },
      { type: 'issue', statusId: inProgress },
      { type: 'issue', statusId: inProgress },
      { type: 'issue', statusId: done }
    ] as const
    await transaction.insert(card).values([
      ...rows.map((row, index) => ({ projectId: created!.id, number: index + 1, rank: index + 1, title: `Card ${index + 1}`, ...row })),
      { projectId: other!.id, number: 1, rank: 1, title: 'Elsewhere', statusId: await statusIdOf(transaction, other!.id, 'done') }
    ])

    // Open is everything not done, so it includes the cards in progress; epics are not issues.
    await expect(getProject(transaction, created!.id, ownerId)).resolves.toMatchObject({
      openIssues: 3,
      inProgressIssues: 2,
      doneIssues: 1
    })
  })
})
