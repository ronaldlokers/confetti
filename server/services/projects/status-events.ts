import { sql } from 'drizzle-orm'

// Every query is bounded by `domain_event_project_occurred_at_idx` (project_id, occurred_at) for the project filter;
// the type and status filters run on those rows. Cards join by their uuid, so no query per card.
// A card created straight in another status than the default one counts as a change to it.
export const statusEvents = (projectId: string) => sql`
  select e.id, e.aggregate_id, e.occurred_at, coalesce(e.payload->'changes'->>'status', e.payload->>'status') as status
  from domain_event e
  where e.project_id = ${projectId} and (
    (e.type = 'card.updated' and e.payload->'changes' ? 'status') or (e.type = 'card.created' and e.payload ? 'statusSet'))`
