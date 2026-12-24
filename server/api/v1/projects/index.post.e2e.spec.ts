/// <reference types="node" />

import { setupE2e } from '~~/test/e2e'
import { eq } from 'drizzle-orm'
import { describe, expect, test } from 'vitest'

import { database, registerCleanup } from '~~/test/e2e-cleanup'
import { user } from '#server/database/schema/auth'
import { project } from '#server/database/schema/project'
import { createTestAccount, loginTestAccount } from '~~/test/fixtures/auth'
import { openPage } from '~~/test/helpers/page'
import { uniquePrefix } from '~~/test/helpers/prefix'

const prefix = uniquePrefix()

let createdProjectId: string | undefined
let registeredEmail: string | undefined

registerCleanup(() => {
  const rows = { projectId: createdProjectId, email: registeredEmail }
  createdProjectId = undefined
  registeredEmail = undefined
  return rows
})

describe('create project API', async () => {
  await setupE2e()

  test('enforces authentication and validation before creating a project', async () => {
    const page = await openPage('/login')

    const anonymousStatus = await page.evaluate(async (prefix) => {
      const response = await fetch('/api/v1/projects', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Confetti', prefix })
      })

      return response.status
    }, prefix)

    expect(anonymousStatus).toBe(401)

    const account = await createTestAccount({ name: 'Project Owner' })
    registeredEmail = account.email
    await loginTestAccount(page, account)

    const invalidStatus = await page.evaluate(async () => {
      const response = await fetch('/api/v1/projects', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: '', prefix: 'not valid' })
      })

      return response.status
    })

    expect(invalidStatus).toBe(400)

    const created = await page.evaluate(async (prefix) => {
      const response = await fetch('/api/v1/projects', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: ' Confetti ', prefix: ` ${prefix.toLowerCase()} ` })
      })

      return {
        status: response.status,
        body: await response.json()
      }
    }, prefix)

    const projectId = created.body.id as string
    createdProjectId = projectId
    expect(created).toMatchObject({
      status: 201,
      body: {
        id: expect.any(String),
        name: 'Confetti',
        prefix,
        createdAt: expect.any(String),
        updatedAt: expect.any(String)
      }
    })

    const [owner] = await database
      .select({ id: user.id })
      .from(user)
      .where(eq(user.email, account.email))
    const [storedProject] = await database
      .select({ ownerId: project.ownerId })
      .from(project)
      .where(eq(project.id, projectId))

    expect(storedProject?.ownerId).toBe(owner?.id)

    const duplicateStatus = await page.evaluate(async (prefix) => {
      const response = await fetch('/api/v1/projects', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Another project', prefix })
      })

      return response.status
    }, prefix)

    expect(duplicateStatus).toBe(409)
  })
})
