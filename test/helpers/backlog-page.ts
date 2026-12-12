import { createPage, waitForHydration } from '@nuxt/test-utils/e2e'
import { eq } from 'drizzle-orm'

import { user } from '~~/server/database/schema/auth'
import { card } from '~~/server/database/schema/card'
import { project } from '~~/server/database/schema/project'
import type { CardBacklogSection } from '#shared/constants/card'
import { createDefaultSections } from '~~/server/services/projects/sections'
import { type CreatedRows, database } from '~~/test/e2e-cleanup'
import { createTestAccount, loginTestAccount } from '~~/test/fixtures/auth'

// Logs in a fresh owner, seeds a "CF" project with one card per given section and opens its backlog.
// `track` gets the created ids as soon as they exist, so the spec's cleanup can remove them.
export async function openBacklogPage(sections: Array<[CardBacklogSection]>, track: (rows: CreatedRows) => void) {
  const page = await createPage('/login')
  const account = await createTestAccount()
  track({ email: account.email })
  await loginTestAccount(page, account)
  const [owner] = await database.select().from(user).where(eq(user.email, account.email))
  if (!owner) throw new Error('Project owner was not found')
  const [createdProject] = await database.insert(project)
    .values({ ownerId: owner.id, name: 'Confetti', prefix: 'CF' })
    .returning()
  if (!createdProject) throw new Error('Project was not returned')
  track({ email: account.email, userId: owner.id, projectId: createdProject.id })
  await createDefaultSections(database, createdProject.id)
  await database.insert(card).values(sections.map(([backlogSection], index) => ({
    projectId: createdProject.id,
    number: index + 1,
    rank: index + 1,
    title: `Card ${index + 1}`,
    backlogSection
  })))
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto(new URL(`/projects/${createdProject.id}/backlog`, page.url()).href)
  await waitForHydration(page, page.url(), 'hydration')
  return page
}
