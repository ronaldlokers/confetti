import { execFileSync } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { env } from 'node:process'
import { randomUUID } from 'node:crypto'
import { hashPassword } from 'better-auth/crypto'
import { expect, test, vi } from 'vitest'

import { useDatabase } from './index'
import { runMigrations } from './migrate'
import { createCard } from '#server/services/cards/create-card'
import { getCard } from '#server/services/cards/get-card'
import { createDefaultSections } from '#server/services/projects/sections'
import { listProjects } from '#server/services/projects/list-projects'
import { createScratchDatabase } from '~~/test/helpers/database'

// The PostgreSQL 18 client tools from the same image as compose.yaml, so the test needs no local install
// and the client matches the server version. Host networking reaches the server on localhost.
// The host network reaches compose.dev.yaml's database; the devcontainer points this at its own (.devcontainer/compose.yaml).
function postgresTool(args: string[], input?: Buffer) {
  const network = env.CONFETTI_TEST_DOCKER_NETWORK ?? 'host'
  return execFileSync('docker', ['run', '--rm', '-i', '--network', network, 'postgres:18-alpine', ...args], {
    input,
    maxBuffer: 64 * 1024 * 1024
  })
}

test('a backup of an older version restores into an empty installation, which then migrates and works', { timeout: 120_000 }, async () => {
  // The source is an installation one version behind: every migration but the last.
  const folder = mkdtempSync(join(tmpdir(), 'confetti-migrations-'))
  cpSync('server/database/migrations', folder, { recursive: true })
  const journalPath = join(folder, 'meta/_journal.json')
  const journal = JSON.parse(readFileSync(journalPath, 'utf8'))
  writeFileSync(journalPath, JSON.stringify({ ...journal, entries: journal.entries.slice(0, -1) }))

  const { url: sourceUrl, database: source } = await createScratchDatabase()
  const { url: targetUrl, database: target } = await createScratchDatabase()

  try {
    await runMigrations(sourceUrl, folder)
    const userId = randomUUID()
    await source.$client.query(`INSERT INTO "user" (id, name, email) VALUES ($1, 'Backup', 'backup@example.com')`, [userId])
    await source.$client.query(
      `INSERT INTO account (id, account_id, provider_id, user_id, password, updated_at) VALUES ($1, $2, 'credential', $2, $3, now())`,
      [randomUUID(), userId, await hashPassword('backup-password')]
    )
    // createProject relies on the newest migration, so the project is inserted as the older version stored it.
    const { rows: [project] } = await source.$client.query(
      `INSERT INTO project (owner_id, name, prefix) VALUES ($1, 'Backed up', 'BK') RETURNING id`, [userId]
    )
    // The source already has project members (migration 0035), so the owner needs a row; only the newest migration is missing.
    await source.$client.query(`INSERT INTO project_member (project_id, user_id, role) VALUES ($1, $2, 'owner')`, [project.id, userId])
    await createDefaultSections(source, project.id)
    // The card too: the newest migration added a card column.
    await source.$client.query(`INSERT INTO card (project_id, number, rank, title) VALUES ($1, 1, 1, 'Survives the restore')`, [project.id])

    // The documented commands (README, "Back up and restore"), with a connection URL instead of -U and -d.
    const dump = postgresTool(['pg_dump', '-Fc', sourceUrl])
    postgresTool(['pg_restore', '--clean', '--if-exists', '--no-owner', '--single-transaction', '-d', targetUrl], dump)

    // Starting the new version applies the migrations the backup is missing.
    await runMigrations(targetUrl)
    const { rows } = await target.$client.query('SELECT count(*)::int AS count FROM drizzle.__drizzle_migrations')
    expect(rows[0].count).toBe(journal.entries.length)

    expect((await listProjects(target, userId)).map(row => row.name)).toEqual(['Backed up'])
    expect(await getCard(target, 'BK-1', userId)).toMatchObject({ title: 'Survives the restore' })
    // Numbering carries on after the restored card.
    expect(await createCard(target, userId, project.id, { title: 'After the restore', description: null, backlogSection: 'inbox' })).toMatchObject({ number: 2 })

    // The auth module connects to CONFETTI_DATABASE_URL when it is first imported.
    vi.stubEnv('CONFETTI_DATABASE_URL', targetUrl)
    const { auth } = await import('~~/lib/auth')
    const signIn = await auth.api.signInEmail({ body: { email: 'backup@example.com', password: 'backup-password' } })
    expect(signIn.user.id).toBe(userId)
    // The pool that the auth module opened.
    await useDatabase().$client.end()
  } finally {
    vi.unstubAllEnvs()
    rmSync(folder, { recursive: true, force: true })
  }
})
