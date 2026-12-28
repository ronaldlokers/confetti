ALTER TABLE "card_reminder" ALTER COLUMN "starts_at" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "card_reminder" ALTER COLUMN "slot_at" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "card_reminder" ALTER COLUMN "due_at" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "card_reminder" ADD COLUMN "date_field_id" uuid;--> statement-breakpoint
ALTER TABLE "card_reminder" ADD COLUMN "offset_days" integer;--> statement-breakpoint
ALTER TABLE "card_reminder" ADD COLUMN "time_of_day" text;--> statement-breakpoint
ALTER TABLE "card_reminder" ADD CONSTRAINT "card_reminder_date_field_id_custom_field_id_fk" FOREIGN KEY ("date_field_id") REFERENCES "public"."custom_field"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "card_reminder" ADD CONSTRAINT "card_reminder_relative_complete" CHECK (("card_reminder"."offset_days" is null) = ("card_reminder"."time_of_day" is null) and ("card_reminder"."date_field_id" is null or "card_reminder"."offset_days" is not null));--> statement-breakpoint
ALTER TABLE "card_reminder" ADD CONSTRAINT "card_reminder_relative_once" CHECK ("card_reminder"."offset_days" is null or "card_reminder"."recurrence" is null);--> statement-breakpoint
ALTER TABLE "card_reminder" ADD CONSTRAINT "card_reminder_fixed_has_times" CHECK ("card_reminder"."offset_days" is not null or num_nonnulls("card_reminder"."starts_at", "card_reminder"."slot_at", "card_reminder"."due_at") = 3);