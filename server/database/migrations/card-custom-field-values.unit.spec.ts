import { readFileSync } from 'node:fs'

import { expect, test } from 'vitest'

// Existing issues keep working unchanged: the migration only adds the value table, with no backfill.
test('only creates the card custom field value table and changes no existing table', () => {
  const migration = readFileSync(new URL('./0033_card_custom_field_values.sql', import.meta.url), 'utf8')
  const statements = migration.split('--> statement-breakpoint').map(statement => statement.trim()).filter(Boolean)

  expect(statements).toHaveLength(5)
  for (const statement of statements) {
    expect(statement).toMatch(/^(CREATE TABLE|ALTER TABLE|CREATE INDEX "\w+" ON) "card_custom_field_value"/)
  }
})
