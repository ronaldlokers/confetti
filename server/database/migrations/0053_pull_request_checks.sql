ALTER TABLE "pull_request" ADD COLUMN "head" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "pull_request" ADD COLUMN "checks" text DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE "pull_request" ADD COLUMN "review" text DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE "pull_request" ADD CONSTRAINT "pull_request_checks" CHECK ("pull_request"."checks" in ('none','passing','failing','running'));--> statement-breakpoint
ALTER TABLE "pull_request" ADD CONSTRAINT "pull_request_review" CHECK ("pull_request"."review" in ('none','approved','changes_requested'));--> statement-breakpoint
-- A new result writes no domain event, and an open card shows it.
CREATE FUNCTION "notify_live_pull_request"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('confetti_live', json_build_object('project', project_id)::text) FROM connected_repository WHERE id = NEW.repository_id;
  RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "pull_request_live" AFTER UPDATE OF "checks", "review" ON "pull_request" FOR EACH ROW
  WHEN (OLD.checks IS DISTINCT FROM NEW.checks OR OLD.review IS DISTINCT FROM NEW.review) EXECUTE FUNCTION "notify_live_pull_request"();
