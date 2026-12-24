import { env } from 'node:process'

import { and, eq, inArray } from 'drizzle-orm'
import pg from 'pg'

import { type Database, useDatabase } from '#server/database'
import { projectMember } from '#server/database/schema/project-member'

const HEARTBEAT = 25_000
/** An open stream is never checked again, so it ends now and then: the browser reconnects and signs in anew. */
const MAX_AGE = 60 * 60_000

type Stream = { userId: string, send: (text: string) => void, end: () => void }

/**
 * Passes the database's change signals (migration 0042) on to the open pages as server-sent events:
 * - `ready`: signals arrive from now on. A second one means some may have been missed, so load everything again.
 * - `project` with an id: something changed in a project this person is in.
 * - `user`: something changed for this person alone, such as their notifications.
 * One database connection listens for the whole process. It opens with the first stream and comes back by itself.
 */
export function createLiveUpdates(databaseUrl: string, database: () => Pick<Database, 'select'>, retryAfter = 2000) {
  const streams = new Set<Stream>()
  let client: pg.Client | undefined
  let listening = false
  let closed = false

  function listen() {
    if (client || closed) return
    const current = client = new pg.Client({ connectionString: databaseUrl, connectionTimeoutMillis: 5000, keepAlive: true })
    const lost = (error?: Error) => {
      if (client !== current) return
      client = undefined
      listening = false
      if (closed) return
      console.error('Live updates lost the database connection, trying again:', error?.message ?? 'connection closed')
      current.end().catch(() => {})
      setTimeout(listen, retryAfter).unref()
    }
    current.on('error', lost)
    current.on('end', () => lost())
    current.on('notification', ({ payload }) => {
      deliver(JSON.parse(payload!)).catch(error => console.error('Could not deliver a live update:', error))
    })
    current.connect().then(() => current.query('LISTEN confetti_live')).then(() => {
      if (client !== current) return
      listening = true
      for (const stream of streams) stream.send('event: ready\ndata:\n\n')
    }).catch(lost)
  }

  async function deliver(signal: { project?: string, user?: string }) {
    if (signal.user) {
      for (const stream of streams) if (stream.userId === signal.user) stream.send('event: user\ndata:\n\n')
    }
    if (signal.project && streams.size) {
      // Asked for every signal, so someone who left the project hears nothing more.
      const members = await database().select({ id: projectMember.userId }).from(projectMember).where(and(
        eq(projectMember.projectId, signal.project),
        inArray(projectMember.userId, [...new Set([...streams].map(stream => stream.userId))])
      ))
      const ids = new Set(members.map(member => member.id))
      for (const stream of streams) if (ids.has(stream.userId)) stream.send(`event: project\ndata: ${signal.project}\n\n`)
    }
  }

  /** A person's event stream, until `signal` aborts (the browser left). */
  function open(userId: string, signal: AbortSignal) {
    const encoder = new TextEncoder()
    return new ReadableStream<Uint8Array>({
      start(controller) {
        const stream: Stream = {
          userId,
          send: text => controller.enqueue(encoder.encode(text)),
          end() {
            if (!streams.delete(stream)) return
            clearInterval(heartbeat)
            clearTimeout(expiry)
            controller.close()
          }
        }
        // Keeps proxies from closing a quiet connection.
        const heartbeat = setInterval(() => stream.send(':\n\n'), HEARTBEAT)
        const expiry = setTimeout(stream.end, MAX_AGE)
        streams.add(stream)
        if (closed || signal.aborted) return stream.end()
        signal.addEventListener('abort', stream.end, { once: true })
        // Sent at once, so the browser sees the connection open.
        stream.send(listening ? 'event: ready\ndata:\n\n' : ':\n\n')
        listen()
      }
    })
  }

  /** Ends every stream and stops listening, for good. */
  async function close() {
    closed = true
    for (const stream of streams) stream.end()
    await client?.end().catch(() => {})
  }

  return { open, close, openStreams: () => streams.size }
}

let liveUpdates: ReturnType<typeof createLiveUpdates> | undefined

export const useLiveUpdates = () => liveUpdates ??= createLiveUpdates(env.CONFETTI_DATABASE_URL ?? '', useDatabase)
