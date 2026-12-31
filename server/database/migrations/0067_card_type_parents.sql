ALTER TABLE "card_type" ADD COLUMN "parent_type_ids" uuid[];--> statement-breakpoint
ALTER TABLE "card_type" ADD COLUMN "parent_required" boolean DEFAULT false NOT NULL;