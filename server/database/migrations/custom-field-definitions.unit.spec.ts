import { readFileSync } from 'node:fs'

import { expect, test } from 'vitest'

// Existing projects keep working unchanged: the migration only adds the two new tables, with no backfill.
test('only creates the custom field tables and changes no existing table', () => {
  const migration = readFileSync(new URL('./0032_custom_field_definitions.sql', import.meta.url), 'utf8')
  const statements = migration.split('--> statement-breakpoint').map(statement => statement.trim()).filter(Boolean)

  expect(statements).toHaveLength(6)
  for (const statement of statements) {
    expect(statement).toMatch(/^(CREATE TABLE|ALTER TABLE|CREATE UNIQUE INDEX "\w+" ON) "custom_field(_option)?"/)
  }
})
