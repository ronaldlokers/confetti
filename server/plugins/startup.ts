import process, { argv, env, exit } from 'node:process'

import { ConfigError, loadConfig } from '#server/config'
import { useDatabase } from '#server/database'
import { runMigrations } from '#server/database/migrate'
import { useLiveUpdates } from '#server/services/live-updates'

async function migrate(databaseUrl: string) {
  try {
    await runMigrations(databaseUrl)
    console.info('Database migrations are up to date')
  } catch (error) {
    console.error('Database migration failed, Confetti will not start:', error)
    exit(1)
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
    migrate(config.databaseUrl).then(() => exit(0))
    return
  }

  if (config.migrateOnStart) {
    // No request is handled before the migrations have finished.
    const migrated = migrate(config.databaseUrl)
    nitroApp.hooks.hook('request', () => migrated)
  }

  // Nitro waits for open connections before it stops, and live updates never finish by themselves. Only next to Nitro's
  // own handler: a signal with a handler no longer stops the process.
  if (!import.meta.dev && !env.NITRO_SHUTDOWN_DISABLED) {
    for (const signal of (env.NITRO_SHUTDOWN_SIGNALS || 'SIGTERM SIGINT').split(' ')) {
      process.once(signal.trim(), () => void useLiveUpdates().close())
    }
  }

  // Runs after Nitro's SIGTERM handling has let running requests finish.
  nitroApp.hooks.hook('close', async () => {
    await useDatabase().$client.end()
  })
})
