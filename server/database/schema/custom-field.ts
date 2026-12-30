import { relations, sql } from 'drizzle-orm'
import { boolean, check, integer, pgTable, timestamp, unique, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core'

import {
  CURRENCY_CODE_REGEX,
  CUSTOM_FIELD_NAME_MAX_LENGTH,
  CUSTOM_FIELD_OPTION_NAME_MAX_LENGTH,
  CUSTOM_FIELD_RANGE_TYPES,
  CUSTOM_FIELD_TYPES,
  type CustomFieldRangeType,
  type CustomFieldType
} from '../../../shared/constants/project'
import { project } from './project'

/**
 * A project's own field for its issues, shown in position order. Archived (archived_at set) instead of deleted,
 * so issues keep their values. The type and a range's
 * data type never change; currency fields and currency ranges, and only those, carry a currency code.
 */
export const customField = pgTable(
  'custom_field',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => project.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: CUSTOM_FIELD_NAME_MAX_LENGTH }).notNull(),
    type: varchar('type', { length: 13 }).$type<CustomFieldType>().notNull(),
    currency: varchar('currency', { length: 3 }),
    rangeOf: varchar('range_of', { length: 8 }).$type<CustomFieldRangeType>(),
    position: integer('position').notNull(),
    // Shown on board cards; the services keep it off for archived fields and cap it per project.
    showOnCard: boolean('show_on_card').notNull().default(false),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull()
  },
  table => [
    // Lets issue values reference (project_id, field_id), so an issue only holds fields of its own project.
    unique('custom_field_project_id_id_unique').on(table.projectId, table.id),
    // Archived fields keep their name, so restoring one never clashes.
    uniqueIndex('custom_field_project_id_name_unique').on(table.projectId, sql`lower(${table.name})`),
    check('custom_field_name_not_blank', sql`length(trim(${table.name})) > 0`),
    check('custom_field_type_valid', sql`${table.type} in (${sql.raw(CUSTOM_FIELD_TYPES.map(type => `'${type}'`).join(', '))})`),
    check('custom_field_position_positive', sql`${table.position} > 0`),
    check('custom_field_currency_only_for_currency', sql`(${table.type} = 'currency' or ${table.rangeOf} is not distinct from 'currency') = (${table.currency} is not null)`),
    check('custom_field_range_of_only_for_range', sql`(${table.type} = 'range') = (${table.rangeOf} is not null)`),
    check('custom_field_range_of_valid', sql`${table.rangeOf} in (${sql.raw(CUSTOM_FIELD_RANGE_TYPES.map(type => `'${type}'`).join(', '))})`),
    check('custom_field_currency_format', sql`${table.currency} ~ ${sql.raw(`'${CURRENCY_CODE_REGEX.source}'`)}`)
  ]
)

/**
 * A choice of a single-select field, in position order. Renaming keeps its id, so issues keep the choice;
 * deleting it clears the choice on issues. The services only add options to single-select fields.
 */
export const customFieldOption = pgTable(
  'custom_field_option',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    fieldId: uuid('field_id')
      .notNull()
      .references(() => customField.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: CUSTOM_FIELD_OPTION_NAME_MAX_LENGTH }).notNull(),
    position: integer('position').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
  },
  table => [
    // Lets issue values reference (field_id, option_id), so a value only holds an option of its own field.
    unique('custom_field_option_field_id_id_unique').on(table.fieldId, table.id),
    uniqueIndex('custom_field_option_field_id_name_unique').on(table.fieldId, sql`lower(${table.name})`),
    check('custom_field_option_name_not_blank', sql`length(trim(${table.name})) > 0`),
    check('custom_field_option_position_positive', sql`${table.position} > 0`)
  ]
)

export const customFieldRelations = relations(customField, ({ one, many }) => ({
  project: one(project, { fields: [customField.projectId], references: [project.id] }),
  options: many(customFieldOption)
}))

export const customFieldOptionRelations = relations(customFieldOption, ({ one }) => ({
  field: one(customField, { fields: [customFieldOption.fieldId], references: [customField.id] })
}))
