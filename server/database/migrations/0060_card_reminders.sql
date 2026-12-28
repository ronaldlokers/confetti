CREATE TABLE "card_reminder" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"card_id" uuid NOT NULL,
	"created_by_id" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"slot_at" timestamp with time zone NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"time_zone" text NOT NULL,
	"recurrence" text,
	"note" text,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "card_reminder_recurrence_valid" CHECK ("card_reminder"."recurrence" in ('daily', 'weekly', 'monthly')),
	CONSTRAINT "card_reminder_note_length" CHECK (char_length("card_reminder"."note") between 1 and 500)
);
--> statement-breakpoint
ALTER TABLE "card_reminder" ADD CONSTRAINT "card_reminder_card_id_card_id_fk" FOREIGN KEY ("card_id") REFERENCES "public"."card"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "card_reminder" ADD CONSTRAINT "card_reminder_created_by_id_user_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "card_reminder_card_id_due_at_index" ON "card_reminder" USING btree ("card_id","due_at");