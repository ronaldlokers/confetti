import { randomUUID } from 'node:crypto'
import { env } from 'node:process'

import { TransactionRollbackError } from 'drizzle-orm/errors'
import { afterAll, expect, test } from 'vitest'

import { createDatabase, type Database } from '#server/database'
import { user } from '#server/database/schema/auth'
import { projectMember } from '#server/database/schema/project-member'
import { PROJECT_MEMBER_ROLES, roleAllows } from '#shared/constants/project'
import { uniquePrefix } from '~~/test/helpers/prefix'
import { changeLink, listLinks } from '../cards/card-links'
import { deleteComment } from '../cards/change-comment'
import { createComment } from '../cards/create-comment'
import { getCard } from '../cards/get-card'
import { listCardEvents } from '../cards/list-card-events'
import { createCard } from '../cards/create-card'
import { deleteCard } from '../cards/delete-card'
import { listBoardCards } from '../cards/list-board-cards'
import { updateCard } from '../cards/update-card'
import { setProjectArchived } from './archive-project'
import { createCustomField } from './custom-fields'
import { createLabel, listLabels } from './labels'
import { createProject } from './create-project'
import { ProjectForbiddenError, requireProjectRole } from './project-access'
import { addSection, listSections, setProjectMode } from './sections'
import { renameProject } from './update-project'

const databaseUrl = env.CONFETTI_DATABASE_URL
if (!databaseUrl) throw new Error('CONFETTI_DATABASE_URL is required to run database tests')

const database = createDatabase(databaseUrl)
type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]

afterAll(async () => {
  await database.$client.end()
})

async function inRollbackTransaction(assertions: (transaction: Tx) => Promise<void>) {
  try {
    await database.transaction(async (transaction) => {
      await assertions(transaction)
      transaction.rollback()
    })
  } catch (error) {
    if (error instanceof TransactionRollbackError) return
    throw error
  }
  throw new Error('Test transaction was not rolled back')
}

/** One project with an Owner, a Member and a Viewer, and a person who is not in it. */
async function seed(transaction: Tx) {
  const ids = { owner: randomUUID(), member: randomUUID(), viewer: randomUUID(), outsider: randomUUID() }
  await transaction.insert(user).values(Object.entries(ids).map(([name, id]) => ({ id, name, email: `${id}@example.com` })))
  const created = await createProject(transaction, ids.owner, { name: 'Roles', prefix: uniquePrefix() })
  await transaction.insert(projectMember).values([
    { projectId: created.id, userId: ids.member, role: 'member' },
    { projectId: created.id, userId: ids.viewer, role: 'viewer' }
  ])
  const issue = await createCard(transaction, ids.owner, created.id, { title: 'Issue', description: null, backlogSection: 'ready' })
  return { ids, projectId: created.id, prefix: created.prefix, issueKey: issue.key }
}

test('roleAllows orders viewer < member < owner', () => {
  const grid = PROJECT_MEMBER_ROLES.map(role => PROJECT_MEMBER_ROLES.map(minimum => roleAllows(role, minimum)))
  expect(grid).toEqual([[true, false, false], [true, true, false], [true, true, true]])
})

test('requireProjectRole finds members, hides outsiders and refuses a lower role', async () => {
  await inRollbackTransaction(async (tx) => {
    const { ids, projectId, prefix } = await seed(tx)
    expect(await requireProjectRole(tx, ids.viewer, { id: projectId }, 'viewer')).toMatchObject({ id: projectId, role: 'viewer' })
    expect(await requireProjectRole(tx, ids.member, { prefix }, 'member')).toMatchObject({ id: projectId, role: 'member' })
    expect(await requireProjectRole(tx, ids.outsider, { id: projectId }, 'viewer')).toBeUndefined()
    await expect(requireProjectRole(tx, ids.viewer, { id: projectId }, 'member')).rejects.toBeInstanceOf(ProjectForbiddenError)
    await expect(requireProjectRole(tx, ids.member, { prefix }, 'owner')).rejects.toBeInstanceOf(ProjectForbiddenError)
  })
})

test('a Viewer reads everything and changes nothing; an outsider sees nothing', async () => {
  await inRollbackTransaction(async (tx) => {
    const { ids, projectId, issueKey } = await seed(tx)
    expect(await listSections(tx, projectId, ids.viewer)).toBeDefined()
    expect(await listBoardCards(tx, projectId, ids.viewer)).toBeDefined()
    expect(await listLabels(tx, projectId, ids.viewer)).toBeDefined()
    expect(await listSections(tx, projectId, ids.outsider)).toBeUndefined()
    expect(await listBoardCards(tx, projectId, ids.outsider)).toBeUndefined()

    const forbidden = (action: () => Promise<unknown>) => expect(action()).rejects.toBeInstanceOf(ProjectForbiddenError)
    await forbidden(() => createCard(tx, ids.viewer, projectId, { title: 'No', description: null, backlogSection: 'ready' }))
    await forbidden(() => updateCard(tx, ids.viewer, issueKey, { title: 'No' }))
    await forbidden(() => deleteCard(tx, ids.viewer, issueKey))
    await forbidden(() => createComment(tx, ids.viewer, issueKey, 'No'))
    await forbidden(() => addSection(tx, ids.viewer, projectId, { name: 'No' }))
    await forbidden(() => createLabel(tx, ids.viewer, projectId, { name: 'No' }))
  })
})

test('a Member works on cards, sections and labels but not on project settings', async () => {
  await inRollbackTransaction(async (tx) => {
    const { ids, projectId, issueKey } = await seed(tx)
    expect(await updateCard(tx, ids.member, issueKey, { title: 'Edited' })).toBeDefined()
    expect(await addSection(tx, ids.member, projectId, { name: 'Review' })).toBeDefined()
    expect(await createLabel(tx, ids.member, projectId, { name: 'Bug' })).toBeDefined()

    const forbidden = (action: () => Promise<unknown>) => expect(action()).rejects.toBeInstanceOf(ProjectForbiddenError)
    await forbidden(() => renameProject(tx, ids.member, projectId, { name: 'Renamed' }))
    await forbidden(() => setProjectMode(tx, ids.member, projectId, { mode: 'sprints' }))
    await forbidden(() => setProjectArchived(tx, ids.member, projectId, true))
    await forbidden(() => createCustomField(tx, ids.member, projectId, { name: 'Cost', type: 'text' }))
  })
})

test('an Owner keeps every ability', async () => {
  await inRollbackTransaction(async (tx) => {
    const { ids, projectId } = await seed(tx)
    expect(await renameProject(tx, ids.owner, projectId, { name: 'Renamed' })).toBe(true)
    expect(await createCustomField(tx, ids.owner, projectId, { name: 'Cost', type: 'text' })).toBeDefined()
    expect(await setProjectArchived(tx, ids.owner, projectId, true)).toBe(true)
  })
})

test('only an Owner may delete a comment of someone else', async () => {
  await inRollbackTransaction(async (tx) => {
    const { ids, issueKey } = await seed(tx)
    const written = await createComment(tx, ids.owner, issueKey, 'Mine')
    await expect(deleteComment(tx, ids.member, issueKey, written.id)).rejects.toThrow('delete')
    await expect(deleteComment(tx, ids.owner, issueKey, written.id)).resolves.toBeDefined()
  })
})

test('links, blockers and link events never reveal a project the person is not a member of', async () => {
  await inRollbackTransaction(async (tx) => {
    const { ids, issueKey } = await seed(tx)
    const secret = await createProject(tx, ids.owner, { name: 'Secret', prefix: uniquePrefix() })
    const hidden = await createCard(tx, ids.owner, secret.id, { title: 'Hidden', description: null, backlogSection: 'ready' })
    await changeLink(tx, ids.owner, hidden.key, { kind: 'blocks', target: issueKey })

    expect(await listLinks(tx, ids.owner, issueKey)).toHaveLength(1)
    expect(await listLinks(tx, ids.member, issueKey)).toEqual([])
    expect((await getCard(tx, issueKey, ids.owner))?.blockers).toHaveLength(1)
    expect((await getCard(tx, issueKey, ids.member))?.blockers).toEqual([])
    const kinds = async (userId: string) => (await listCardEvents(tx, issueKey, userId))?.map(event => event.type) ?? []
    expect(await kinds(ids.owner)).toContain('card.link.changed')
    expect(await kinds(ids.member)).not.toContain('card.link.changed')
  })
})
