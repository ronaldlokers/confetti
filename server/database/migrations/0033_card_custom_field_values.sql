CREATE TABLE "card_custom_field_value" (
	"project_id" uuid NOT NULL,
	"card_id" uuid NOT NULL,
	"field_id" uuid NOT NULL,
	"text_value" text,
	"number_value" numeric,
	"date_value" date,
	"boolean_value" boolean,
	"option_id" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "card_custom_field_value_pk" PRIMARY KEY("card_id","field_id"),
	CONSTRAINT "card_custom_field_value_one_value" CHECK (num_nonnulls("card_custom_field_value"."text_value", "card_custom_field_value"."number_value", "card_custom_field_value"."date_value", "card_custom_field_value"."boolean_value", "card_custom_field_value"."option_id") = 1)
);
--> statement-breakpoint
ALTER TABLE "card_custom_field_value" ADD CONSTRAINT "card_custom_field_value_card_fk" FOREIGN KEY ("project_id","card_id") REFERENCES "public"."card"("project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "card_custom_field_value" ADD CONSTRAINT "card_custom_field_value_field_fk" FOREIGN KEY ("project_id","field_id") REFERENCES "public"."custom_field"("project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "card_custom_field_value" ADD CONSTRAINT "card_custom_field_value_option_fk" FOREIGN KEY ("field_id","option_id") REFERENCES "public"."custom_field_option"("field_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "card_custom_field_value_field_id_index" ON "card_custom_field_value" USING btree ("field_id","option_id");