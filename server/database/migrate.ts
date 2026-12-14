import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'

// Applies pending migrations. Every Confetti process waits for the same advisory lock first, so replicas
// starting together run each migration once. The lock belongs to this connection and ends with it.
export async function runMigrations(databaseUrl: string, migrationsFolder = 'server/database/migrations') {
  const client = new pg.Client({ connectionString: databaseUrl, connectionTimeoutMillis: 5000 })
  await client.connect()

  try {
    await client.query(`SELECT pg_advisory_lock(hashtext('confetti:migrations'))`)
    await migrate(drizzle(client), { migrationsFolder })
  } finally {
    await client.end()
  }
}
