import { randomUUID } from 'node:crypto'

import { expect, test } from 'vitest'

import { CardTypeNotFoundError, listCardTypes } from './card-type'
import { createCard } from './create-card'
import { listTableCards } from './list-table-cards'
import { updateCard } from './update-card'
import { user } from '#server/database/schema/auth'
import { project } from '#server/database/schema/project'
import { createDefaultSections } from '#server/services/projects/sections'
import { tableCardsQuerySchema } from '#shared/contracts/card'
import { inRollbackTransaction } from '~~/test/helpers/database'
import { syncProjectOwners } from '~~/test/helpers/project-owners'
import { uniquePrefix } from '~~/test/helpers/prefix'

test('a card gets a Main type by id or by the old kind name, and can be filtered on it', async () => {
  await inRollbackTransaction(async (tx) => {
    const actorId = randomUUID()
    await tx.insert(user).values({ id: actorId, name: 'Owner', email: `${actorId}@example.com` })
    const projects = await tx.insert(project).values([1, 2].map(() => ({ ownerId: actorId, name: 'Confetti', prefix: uniquePrefix() }))).returning()
    await syncProjectOwners(tx)
    const projectId = projects[0]!.id
    await createDefaultSections(tx, projectId)
    const types = await listCardTypes(tx, projectId)
    expect(types.map(type => `${type.level}:${type.name}`)).toEqual(['epic:Epic', 'issue:Issue', 'issue:Story', 'issue:Bug', 'task:Task'])
    const [epic, , story, bug] = types

    const create = (input: object) => createCard(tx, actorId, projectId, { title: 'Card', description: null, backlogSection: 'inbox', ...input })
    const plain = await create({})
    expect(plain).toMatchObject({ issueKind: null, cardType: { name: 'Issue' } })
    expect(await create({ issueKind: 'bug' })).toMatchObject({ issueKind: 'bug', cardType: { id: bug!.id } })
    expect(await create({ cardTypeId: story!.id, issueKind: 'bug' })).toMatchObject({ issueKind: 'story', cardType: { id: story!.id } })

    // Only a Main type of this project.
    const [foreign] = (await listCardTypes(tx, projects[1]!.id)).filter(type => type.name === 'Bug')
    for (const cardTypeId of [epic!.id, foreign!.id]) await expect(create({ cardTypeId })).rejects.toBeInstanceOf(CardTypeNotFoundError)

    expect(await updateCard(tx, actorId, plain!.key, { issueKind: 'story' })).toMatchObject({ issueKind: 'story', cardType: { id: story!.id } })

    const listed = await listTableCards(tx, projectId, actorId, tableCardsQuerySchema.parse({ cardType: bug!.id }))
    expect(listed!.items.map(item => item.cardType.id)).toEqual([bug!.id])
  })
})
