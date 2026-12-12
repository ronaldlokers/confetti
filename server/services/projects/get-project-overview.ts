import { and, eq, sql } from 'drizzle-orm'

import type { Database } from '#server/database'
import { project } from '#server/database/schema/project'
import { PROJECT_OVERVIEW_RECENT, PROJECT_OVERVIEW_WEEKS, type ProjectOverviewResponse } from '#shared/contracts/project-overview'
import { resolveTimeZone } from '../../../app/utils/format-date'

type OverviewDatabase = Pick<Database, 'select' | 'execute'>

const DAY = 86_400_000

// Every query is bounded by `domain_event_project_occurred_at_idx` (project_id, occurred_at) for the project filter;
// the type and status filters run on those rows. Cards join by their uuid, so no query per card.
const statusEvents = (projectId: string) => sql`
  select e.id, e.aggregate_id, e.occurred_at, e.payload->'changes'->>'status' as status
  from domain_event e
  where e.project_id = ${projectId} and e.type = 'card.updated' and e.payload->'changes' ? 'status'`

/**
 * What the overview derives from domain events, for an owned project (undefined when it is not theirs).
 * Weeks start on Monday in `timeZone`; `now` is injectable for tests.
 */
export async function getProjectOverview(
  database: OverviewDatabase,
  projectId: string,
  ownerId: string,
  timeZone?: string | null,
  now = new Date()
): Promise<ProjectOverviewResponse | undefined> {
  const [owned] = await database
    .select({ prefix: project.prefix })
    .from(project)
    .where(and(eq(project.id, projectId), eq(project.ownerId, ownerId)))
    .limit(1)

  if (!owned) return undefined

  const zone = resolveTimeZone(timeZone)
  const key = sql`${owned.prefix} || '-' || c.number`

  // The Monday (local date) of the current week, then the seven before it as plain calendar dates.
  const current = await database.execute<{ week: string }>(
    sql`select to_char(date_trunc('week', ${now.toISOString()}::timestamptz at time zone ${zone}), 'YYYY-MM-DD') as week`
  )
  const lastMonday = Date.parse(`${current.rows[0]!.week}T00:00:00Z`)
  const weeks = Array.from({ length: PROJECT_OVERVIEW_WEEKS }, (_, index) =>
    new Date(lastMonday - (PROJECT_OVERVIEW_WEEKS - 1 - index) * 7 * DAY).toISOString().slice(0, 10))

  // ponytail: sequential, they share one connection in transactions; Promise.all if latency ever matters.
  // A card done twice in a week counts once: distinct (week, card).
  const done = await database.execute<{ week: string, done: number }>(sql`
      select week, count(*)::int as done from (
        select distinct to_char(date_trunc('week', s.occurred_at at time zone ${zone}), 'YYYY-MM-DD') as week, s.aggregate_id
        from (${statusEvents(projectId)}) s
        join card c on c.id::text = s.aggregate_id and c.project_id = ${projectId} and c.type = 'issue'
        where s.status = 'done' and s.occurred_at >= (${weeks[0]}::timestamp at time zone ${zone})
      ) w group by week`)

  // The latest status change per card must be to done, and the card must still be done.
  const recent = await database.execute<{ key: string, title: string, epic_key: string | null, epic_title: string | null, done_at: Date }>(sql`
      select ${key} as key, c.title, ${owned.prefix} || '-' || ep.number as epic_key, ep.title as epic_title, l.occurred_at as done_at
      from (
        select distinct on (s.aggregate_id) s.aggregate_id, s.occurred_at, s.status
        from (${statusEvents(projectId)}) s
        order by s.aggregate_id, s.occurred_at desc, s.id desc
      ) l
      join card c on c.id::text = l.aggregate_id and c.project_id = ${projectId} and c.type = 'issue' and c.status = 'done'
      left join card ep on ep.id = c.epic_id
      where l.status = 'done'
      order by l.occurred_at desc, c.number desc
      limit ${PROJECT_OVERVIEW_RECENT}`)

  const started = await database.execute<{ key: string, since: Date }>(sql`
      select ${key} as key, l.occurred_at as since
      from (
        select distinct on (s.aggregate_id) s.aggregate_id, s.occurred_at
        from (${statusEvents(projectId)}) s
        where s.status = 'in_progress'
        order by s.aggregate_id, s.occurred_at desc, s.id desc
      ) l
      join card c on c.id::text = l.aggregate_id and c.project_id = ${projectId} and c.type = 'issue' and c.status = 'in_progress'`)

  const perWeek = new Map(done.rows.map(row => [row.week, row.done]))
  return {
    throughput: weeks.map(weekStart => ({ weekStart, done: perWeek.get(weekStart) ?? 0 })),
    recentlyDone: recent.rows.map(row => ({
      key: row.key,
      title: row.title,
      epic: row.epic_key && row.epic_title ? { key: row.epic_key, title: row.epic_title } : null,
      doneAt: new Date(row.done_at).toISOString()
    })),
    inProgressSince: Object.fromEntries(started.rows.map(row => [row.key, new Date(row.since).toISOString()]))
  }
}
