import { env } from 'node:process'
import { drizzle } from 'drizzle-orm/node-postgres'

let database: ReturnType<typeof createDatabase> | undefined

// Connects on first query. The startup plugin checks CONFETTI_DATABASE_URL, with every other setting.
export function createDatabase(databaseUrl: string) {
  // A bounded wait, so an unreachable database fails requests and health checks instead of hanging them.
  return drizzle({ connection: { connectionString: databaseUrl, connectionTimeoutMillis: 5000 } })
}

export type Database = ReturnType<typeof createDatabase>

export function useDatabase(
  databaseUrl = env.CONFETTI_DATABASE_URL ?? ''
) {
  if (database) {
    return database
  }

  database = createDatabase(databaseUrl)

  return database
}
