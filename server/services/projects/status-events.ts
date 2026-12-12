import { sql } from 'drizzle-orm'

// Every query is bounded by `domain_event_project_occurred_at_idx` (project_id, occurred_at) for the project filter;
// the type and status filters run on those rows. Cards join by their uuid, so no query per card.
export const statusEvents = (projectId: string) => sql`
  select e.id, e.aggregate_id, e.occurred_at, e.payload->'changes'->>'status' as status
  from domain_event e
  where e.project_id = ${projectId} and e.type = 'card.updated' and e.payload->'changes' ? 'status'`
