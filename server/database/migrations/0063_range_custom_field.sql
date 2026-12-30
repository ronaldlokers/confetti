ALTER TABLE "card_custom_field_value" DROP CONSTRAINT "card_custom_field_value_one_value";--> statement-breakpoint
ALTER TABLE "custom_field" DROP CONSTRAINT "custom_field_type_valid";--> statement-breakpoint
ALTER TABLE "custom_field" DROP CONSTRAINT "custom_field_currency_only_for_currency";--> statement-breakpoint
ALTER TABLE "card_custom_field_value" ADD COLUMN "number_range_value" "numrange";--> statement-breakpoint
ALTER TABLE "card_custom_field_value" ADD COLUMN "date_range_value" daterange;--> statement-breakpoint
ALTER TABLE "custom_field" ADD COLUMN "range_of" varchar(8);--> statement-breakpoint
ALTER TABLE "card_custom_field_value" ADD CONSTRAINT "card_custom_field_value_one_value" CHECK (num_nonnulls("card_custom_field_value"."text_value", "card_custom_field_value"."number_value", "card_custom_field_value"."date_value", "card_custom_field_value"."boolean_value", "card_custom_field_value"."option_id", "card_custom_field_value"."number_range_value", "card_custom_field_value"."date_range_value") = 1);--> statement-breakpoint
ALTER TABLE "custom_field" ADD CONSTRAINT "custom_field_range_of_only_for_range" CHECK (("custom_field"."type" = 'range') = ("custom_field"."range_of" is not null));--> statement-breakpoint
ALTER TABLE "custom_field" ADD CONSTRAINT "custom_field_range_of_valid" CHECK ("custom_field"."range_of" in ('date', 'number', 'currency'));--> statement-breakpoint
ALTER TABLE "custom_field" ADD CONSTRAINT "custom_field_type_valid" CHECK ("custom_field"."type" in ('text', 'number', 'url', 'currency', 'date', 'checkbox', 'single_select', 'range'));--> statement-breakpoint
ALTER TABLE "custom_field" ADD CONSTRAINT "custom_field_currency_only_for_currency" CHECK (("custom_field"."type" = 'currency' or "custom_field"."range_of" is not distinct from 'currency') = ("custom_field"."currency" is not null));