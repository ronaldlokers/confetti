import type { TestProject } from 'vitest/node'

import { createRunDatabases } from './run-databases'

// Gives every unit worker its own migrated database (see test/use-run-database.ts) and drops them after the run.
export default async function setup(project: TestProject) {
  const { urls, drop } = await createRunDatabases(project.config.maxWorkers)
  project.provide('databaseUrls', urls)
  return drop
}
