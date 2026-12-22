/// <reference types="node" />
import { env } from 'node:process'

import { setupE2e } from '~~/test/e2e'
import { eq, inArray } from 'drizzle-orm'
import { afterAll, afterEach, describe, expect, test } from 'vitest'

import { createDatabase } from '#server/database'
import { user } from '#server/database/schema/auth'
import { project } from '#server/database/schema/project'
import { createTestAccount, loginTestAccount } from '~~/test/fixtures/auth'
import { createDefaultSections } from '#server/services/projects/sections'
import { openPage } from '~~/test/helpers/page'
import { uniquePrefix } from '~~/test/helpers/prefix'
import { syncProjectOwners } from '~~/test/helpers/project-owners'

const privatePrefix = uniquePrefix()
const prefix = uniquePrefix()

const databaseUrl = env.CONFETTI_DATABASE_URL

if (!databaseUrl) {
  throw new Error('CONFETTI_DATABASE_URL is required for E2E tests')
}

if (new URL(databaseUrl).pathname !== '/confetti_test') {
  throw new Error('E2E tests require the confetti_test database')
}

const database = createDatabase(databaseUrl)
let projectId: string | undefined
let emails: string[] = []

afterEach(async () => {
  if (projectId) {
    await database.delete(project).where(eq(project.id, projectId))
    projectId = undefined
  }

  if (emails.length) {
    await database.delete(user).where(inArray(user.email, emails))
    emails = []
  }
})

afterAll(async () => {
  await database.$client.end()
})

describe('project privacy', async () => {
  await setupE2e()

  test('keeps a private project hidden from anonymous and other users', async () => {
    const ownerAccount = await createTestAccount({ name: 'Project Owner' })
    const otherAccount = await createTestAccount({ name: 'Other User' })
    emails.push(ownerAccount.email, otherAccount.email)

    const [privateProjectOwner] = await database
      .select({ id: user.id })
      .from(user)
      .where(eq(user.email, ownerAccount.email))

    if (!privateProjectOwner) {
      throw new Error('Project owner was not found')
    }

    const [created] = await database
      .insert(project)
      .values({
        ownerId: privateProjectOwner.id,
        name: 'Private project',
        prefix: privatePrefix
      })
      .returning({ id: project.id })
    await syncProjectOwners(database)

    if (!created) {
      throw new Error('Project was not returned after creation')
    }

    await createDefaultSections(database, created.id)

    projectId = created.id
    const page = await openPage('/login')
    const anonymousResponse = await page.evaluate(async (projectId) => {
      const response = await fetch(`/api/v1/projects/${projectId}`)

      return { status: response.status, body: await response.text() }
    }, projectId)

    expect(anonymousResponse.status).toBe(401)
    expect(anonymousResponse.body).not.toContain('Private project')

    await loginTestAccount(page, otherAccount)

    const otherUserResponse = await page.evaluate(async ({
      projectId,
      privateProjectOwnerId,
      prefix
    }) => {
      const [detailResponse, sectionsResponse, listResponse, forgedCreateResponse] = await Promise.all([
        fetch(`/api/v1/projects/${projectId}`),
        fetch(`/api/v1/projects/${projectId}/sections`),
        fetch('/api/v1/projects'),
        fetch('/api/v1/projects', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            name: 'Forged project',
            prefix,
            ownerId: privateProjectOwnerId
          })
        })
      ])

      return {
        detail: {
          status: detailResponse.status,
          body: await detailResponse.text()
        },
        sectionsStatus: sectionsResponse.status,
        list: {
          status: listResponse.status,
          body: await listResponse.json() as Array<{ id: string }>
        },
        forgedOwnershipStatus: forgedCreateResponse.status
      }
    }, { projectId, privateProjectOwnerId: privateProjectOwner.id, prefix })

    expect(otherUserResponse.detail.status).toBe(404)
    expect(otherUserResponse.detail.body).not.toContain('Private project')
    expect(otherUserResponse.sectionsStatus).toBe(404)
    expect(otherUserResponse.list.status).toBe(200)
    expect(otherUserResponse.list.body.map(item => item.id)).not.toContain(projectId)
    expect(otherUserResponse.forgedOwnershipStatus).toBe(400)
  })
})
