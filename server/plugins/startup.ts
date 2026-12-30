import { Server } from 'node:net'
import process, { argv, env, exit } from 'node:process'

import { ConfigError, loadConfig } from '#server/config'
import { useDatabase } from '#server/database'
import { runMigrations } from '#server/database/migrate'
import { queueSync } from '#server/services/connectors/sync'
import { sendDueReminders } from '#server/services/push/send-reminders'
import { useLiveUpdates } from '#server/services/live-updates'
import { AdminError, makeAdminByEmail } from '#server/services/admin/administrators'

async function migrate(databaseUrl: string) {
  try {
    await runMigrations(databaseUrl)
    console.info('Database migrations are up to date')
  } catch (error) {
    console.error('Database migration failed, Confetti will not start:', error)
    exit(1)
  }
}

async function makeAdmin(databaseUrl: string, email: string | undefined) {
  if (!email) {
    console.error('Usage: node .output/server/index.mjs --make-admin <email>')
    exit(1)
  }
  await migrate(databaseUrl)
  try {
    await makeAdminByEmail(useDatabase(), email)
  } catch (error) {
    console.error(error instanceof AdminError ? `There is no account with the email address ${email}` : error)
    exit(1)
  }
  console.info(`${email} is now an administrator`)
  exit(0)
}

// Nitro calls listen() right after the plugins, and a plugin cannot hold that back. A command serves nothing, and its
// port is already taken when it runs inside a running container, so listen() is made to do nothing.
function skipListening() {
  Server.prototype.listen = function (this: Server) {
    return this
  }
}

export default defineNitroPlugin((nitroApp) => {
  let config

  try {
    config = loadConfig(env)
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error
    console.error(error.message)
    exit(1)
  }

  // `node .output/server/index.mjs --migrate` migrates and exits, for setups that migrate as a separate step.
  if (argv.includes('--migrate')) {
    skipListening()
    migrate(config.databaseUrl).then(() => exit(0))
    return
  }

  // `--make-admin <email>` makes that account administrator and exits.
  const command = argv.indexOf('--make-admin')
  if (command !== -1) {
    skipListening()
    void makeAdmin(config.databaseUrl, argv[command + 1])
    return
  }

  let migrated = Promise.resolve()
  if (config.migrateOnStart) {
    // No request is handled before the migrations have finished.
    migrated = migrate(config.databaseUrl)
    nitroApp.hooks.hook('request', () => migrated)
  }

  // Recovers the events of a code host that never arrived.
  const sync = () => void queueSync(useDatabase())
  void migrated.then(sync)
  const hourly = setInterval(sync, 60 * 60_000).unref()

  // Due reminders as push notifications. A run that is still busy is left to finish first.
  let pushing = false
  const push = async () => {
    if (pushing) return
    pushing = true
    try {
      await sendDueReminders(useDatabase())
    } catch (error) {
      console.error('Sending due reminders failed:', error)
    } finally {
      pushing = false
    }
  }
  const everyMinute = setInterval(() => void migrated.then(push), 60_000).unref()

  // Nitro waits for open connections before it stops, and live updates never finish by themselves. Only next to Nitro's
  // own handler: a signal with a handler no longer stops the process.
  if (!import.meta.dev && !env.NITRO_SHUTDOWN_DISABLED) {
    for (const signal of (env.NITRO_SHUTDOWN_SIGNALS || 'SIGTERM SIGINT').split(' ')) {
      process.once(signal.trim(), () => void useLiveUpdates().close())
    }
  }

  // Runs after Nitro's SIGTERM handling has let running requests finish.
  nitroApp.hooks.hook('close', async () => {
    clearInterval(hourly)
    clearInterval(everyMinute)
    await useDatabase().$client.end()
  })
})
