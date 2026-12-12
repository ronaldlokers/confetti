import { and, asc, eq } from 'drizzle-orm'

import type { Database } from '#server/database'
import { project } from '#server/database/schema/project'
import { section } from '#server/database/schema/section'

// Names and stored order of the sections every project starts with: the display order, top to bottom.
const DEFAULT_SECTIONS = [
  { key: 'ready', name: 'Ready' },
  { key: 'refined', name: 'Refined' },
  { key: 'inbox', name: 'Inbox' }
]

export class SectionNotFoundError extends Error {
  constructor() {
    super('Section not found in project')
    this.name = 'SectionNotFoundError'
  }
}

/** Gives a new project Ready, Refined and Inbox; call it in the transaction that inserts the project. */
export async function createDefaultSections(database: Pick<Database, 'insert'>, projectId: string) {
  await database.insert(section).values(
    DEFAULT_SECTIONS.map(({ key, name }, position) => ({ projectId, key, name, position }))
  )
}

/** The stored position of every section of the project by key; throws when a required key is not one of them. */
export async function sectionPositions(database: Pick<Database, 'select'>, projectId: string, ...required: string[]) {
  const rows = await database
    .select({ key: section.key, position: section.position })
    .from(section)
    .where(eq(section.projectId, projectId))
  const positions = new Map(rows.map(row => [row.key, row.position]))

  if (required.some(key => !positions.has(key))) throw new SectionNotFoundError()

  return positions
}

/** The sections of an owned project in order, or undefined when the project is not the owner's. */
export async function listSections(database: Pick<Database, 'select'>, projectId: string, ownerId: string) {
  const [owned] = await database
    .select({ id: project.id })
    .from(project)
    .where(and(eq(project.id, projectId), eq(project.ownerId, ownerId)))
    .limit(1)

  if (!owned) return undefined

  return database
    .select({ key: section.key, name: section.name, position: section.position })
    .from(section)
    .where(eq(section.projectId, projectId))
    .orderBy(asc(section.position))
}
