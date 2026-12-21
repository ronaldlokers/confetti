CREATE TABLE "custom_field" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"name" varchar(40) NOT NULL,
	"type" varchar(13) NOT NULL,
	"currency" varchar(3),
	"position" integer NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "custom_field_project_id_id_unique" UNIQUE("project_id","id"),
	CONSTRAINT "custom_field_name_not_blank" CHECK (length(trim("custom_field"."name")) > 0),
	CONSTRAINT "custom_field_type_valid" CHECK ("custom_field"."type" in ('text', 'number', 'url', 'currency', 'date', 'checkbox', 'single_select')),
	CONSTRAINT "custom_field_position_positive" CHECK ("custom_field"."position" > 0),
	CONSTRAINT "custom_field_currency_only_for_currency" CHECK (("custom_field"."type" = 'currency') = ("custom_field"."currency" is not null)),
	CONSTRAINT "custom_field_currency_format" CHECK ("custom_field"."currency" ~ '^[A-Z]{3}$')
);
--> statement-breakpoint
CREATE TABLE "custom_field_option" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"field_id" uuid NOT NULL,
	"name" varchar(40) NOT NULL,
	"position" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "custom_field_option_field_id_id_unique" UNIQUE("field_id","id"),
	CONSTRAINT "custom_field_option_name_not_blank" CHECK (length(trim("custom_field_option"."name")) > 0),
	CONSTRAINT "custom_field_option_position_positive" CHECK ("custom_field_option"."position" > 0)
);
--> statement-breakpoint
ALTER TABLE "custom_field" ADD CONSTRAINT "custom_field_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "custom_field_option" ADD CONSTRAINT "custom_field_option_field_id_custom_field_id_fk" FOREIGN KEY ("field_id") REFERENCES "public"."custom_field"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "custom_field_project_id_name_unique" ON "custom_field" USING btree ("project_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "custom_field_option_field_id_name_unique" ON "custom_field_option" USING btree ("field_id",lower("name"));