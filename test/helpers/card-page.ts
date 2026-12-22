import type { BrowserContextOptions, Locator } from 'playwright-core'
import { eq } from 'drizzle-orm'

import { user } from '~~/server/database/schema/auth'
import { project } from '~~/server/database/schema/project'
import { createDefaultSections } from '~~/server/services/projects/sections'
import { type CreatedRows, database } from '~~/test/e2e-cleanup'
import { createTestAccount, loginTestAccount } from '~~/test/fixtures/auth'
import { openPage } from '~~/test/helpers/page'
import { uniquePrefix } from '~~/test/helpers/prefix'
import { syncProjectOwners } from '~~/test/helpers/project-owners'

export const box = async (locator: Locator) => (await locator.boundingBox())!

// Logs in a fresh owner and creates their project, with a random prefix unless one is given. `track` gets the created ids as soon as
// they exist, so the spec's cleanup can remove them.
export async function seedCardPage(track: (rows: CreatedRows) => void, options: { prefix?: string, context?: BrowserContextOptions } = {}) {
  const page = await openPage('/login', options.context)
  const account = await createTestAccount({ name: 'Project Owner' })
  track({ email: account.email })
  await loginTestAccount(page, account)
  const [owner] = await database.select({ id: user.id }).from(user).where(eq(user.email, account.email))
  if (!owner) throw new Error('Project owner was not found')
  const [createdProject] = await database
    .insert(project)
    .values({ ownerId: owner.id, name: 'Confetti', prefix: options.prefix ?? uniquePrefix() })
    .returning({ id: project.id })
  await syncProjectOwners(database)
  if (!createdProject) throw new Error('Project was not returned after creation')
  track({ email: account.email, userId: owner.id, projectId: createdProject.id })
  await createDefaultSections(database, createdProject.id)
  return { page, projectId: createdProject.id }
}
