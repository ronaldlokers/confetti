ALTER TABLE "connected_repository" ADD COLUMN "synced_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "connected_repository" ADD COLUMN "sync_failed" boolean DEFAULT false NOT NULL;