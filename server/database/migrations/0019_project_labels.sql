CREATE TABLE "card_label" (
	"project_id" uuid NOT NULL,
	"card_id" uuid NOT NULL,
	"label_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "card_label_pk" PRIMARY KEY("card_id","label_id")
);
--> statement-breakpoint
CREATE TABLE "label" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"name" varchar(50) NOT NULL,
	"color" varchar(20) DEFAULT 'neutral' NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "label_project_id_id_unique" UNIQUE("project_id","id"),
	CONSTRAINT "label_name_not_blank" CHECK (length(trim("label"."name")) > 0),
	CONSTRAINT "label_color_valid" CHECK ("label"."color" in ('neutral', 'red', 'orange', 'amber', 'green', 'teal', 'blue', 'violet', 'pink'))
);
--> statement-breakpoint
ALTER TABLE "card_label" ADD CONSTRAINT "card_label_card_fk" FOREIGN KEY ("project_id","card_id") REFERENCES "public"."card"("project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "card_label" ADD CONSTRAINT "card_label_label_fk" FOREIGN KEY ("project_id","label_id") REFERENCES "public"."label"("project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "label" ADD CONSTRAINT "label_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "card_label_label_id_index" ON "card_label" USING btree ("label_id");--> statement-breakpoint
CREATE UNIQUE INDEX "label_project_id_name_unique" ON "label" USING btree ("project_id",lower("name"));