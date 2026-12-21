import { sql } from 'drizzle-orm'
import { boolean, check, date, foreignKey, index, numeric, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core'

import { card } from './card'
import { customField, customFieldOption } from './custom-field'

/**
 * An issue's value for one of its project's custom fields; no row means no value. Exactly one value column is set,
 * the one for the field's type: number and currency share number_value, so false and zero are values too.
 * Deleting a single select's option deletes the rows that chose it.
 */
export const cardCustomFieldValue = pgTable(
  'card_custom_field_value',
  {
    projectId: uuid('project_id').notNull(),
    cardId: uuid('card_id').notNull(),
    fieldId: uuid('field_id').notNull(),
    textValue: text('text_value'),
    numberValue: numeric('number_value'),
    dateValue: date('date_value', { mode: 'string' }),
    booleanValue: boolean('boolean_value'),
    optionId: uuid('option_id'),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull()
  },
  table => [
    primaryKey({ name: 'card_custom_field_value_pk', columns: [table.cardId, table.fieldId] }),
    foreignKey({
      name: 'card_custom_field_value_card_fk',
      columns: [table.projectId, table.cardId],
      foreignColumns: [card.projectId, card.id]
    }).onDelete('cascade'),
    foreignKey({
      name: 'card_custom_field_value_field_fk',
      columns: [table.projectId, table.fieldId],
      foreignColumns: [customField.projectId, customField.id]
    }).onDelete('cascade'),
    foreignKey({
      name: 'card_custom_field_value_option_fk',
      columns: [table.fieldId, table.optionId],
      foreignColumns: [customFieldOption.fieldId, customFieldOption.id]
    }).onDelete('cascade'),
    index('card_custom_field_value_field_id_index').on(table.fieldId, table.optionId),
    check(
      'card_custom_field_value_one_value',
      sql`num_nonnulls(${table.textValue}, ${table.numberValue}, ${table.dateValue}, ${table.booleanValue}, ${table.optionId}) = 1`
    )
  ]
)
