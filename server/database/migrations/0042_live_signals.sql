-- Tells open pages that something changed (server/services/live-updates.ts listens). A signal is sent when the
-- transaction commits, to every running copy of the app, and says only where to look, never what changed.
CREATE FUNCTION "notify_live_project"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('confetti_live', json_build_object('project', NEW.project_id)::text);
  RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE FUNCTION "notify_live_user"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('confetti_live', json_build_object('user', COALESCE(NEW.user_id, OLD.user_id))::text);
  RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "domain_event_live" AFTER INSERT ON "domain_event" FOR EACH ROW EXECUTE FUNCTION "notify_live_project"();--> statement-breakpoint
-- Watching a card writes no domain event, and the open card shows its watchers.
CREATE TRIGGER "card_watch_live" AFTER INSERT OR UPDATE ON "card_watch" FOR EACH ROW EXECUTE FUNCTION "notify_live_project"();--> statement-breakpoint
CREATE TRIGGER "notification_live" AFTER INSERT OR UPDATE OR DELETE ON "notification" FOR EACH ROW EXECUTE FUNCTION "notify_live_user"();
