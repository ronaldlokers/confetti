import { randomUUID } from 'node:crypto'
import { env } from 'node:process'

import { sql } from 'drizzle-orm'
import { afterAll, afterEach, expect, test, vi } from 'vitest'

import { createDatabase } from '#server/database'
import { createLiveUpdates } from './live-updates'

const database = createDatabase(env.CONFETTI_DATABASE_URL!)
let live: ReturnType<typeof createLiveUpdates> | undefined

afterEach(async () => {
  await live?.close()
  vi.restoreAllMocks()
})
afterAll(() => database.$client.end())

/** Live updates with a database connection of a recognisable name; every project has `members`. */
function start(members: string[] = []) {
  const name = `live-${randomUUID()}`
  const url = new URL(env.CONFETTI_DATABASE_URL!)
  url.searchParams.set('application_name', name)
  const select = () => ({ from: () => ({ where: () => Promise.resolve(members.map(id => ({ id }))) }) })
  live = createLiveUpdates(url.href, () => ({ select }) as never, 50)
  return { live, name }
}

/** Opens a stream and collects the events on it. */
function listen(userId: string) {
  const abort = new AbortController()
  const stream = { events: [] as string[], ended: false, leave: () => abort.abort() }
  const reader = live!.open(userId, abort.signal).getReader()
  const decoder = new TextDecoder()
  void (async () => {
    for (let part = await reader.read(); !part.done; part = await reader.read()) {
      const [, event, data] = decoder.decode(part.value).match(/^event: (.*)\ndata: ?(.*)\n\n$/) ?? []
      if (event) stream.events.push([event, data].filter(Boolean).join(' '))
    }
    stream.ended = true
  })()
  return stream
}

const signal = (payload: object) => database.execute(sql`select pg_notify('confetti_live', ${JSON.stringify(payload)})`)

test('a project signal reaches its members and a person signal only that person', async () => {
  start(['mila'])
  const [mila, stranger] = [listen('mila'), listen('stranger')]
  await expect.poll(() => [mila.events, stranger.events]).toEqual([['ready'], ['ready']])

  const project = randomUUID()
  await signal({ project })
  await signal({ user: 'mila' })
  await signal({ user: 'stranger' })
  await expect.poll(() => stranger.events).toEqual(['ready', 'user'])
  await expect.poll(() => mila.events.toSorted()).toEqual([`project ${project}`, 'ready', 'user'])
})

test('a lost database connection comes back and tells every page to load again', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  const { name } = start()
  const mila = listen('mila')
  await expect.poll(() => mila.events).toEqual(['ready'])

  await database.execute(sql`select pg_terminate_backend(pid) from pg_stat_activity where application_name = ${name}`)
  await expect.poll(() => mila.events).toEqual(['ready', 'ready'])
  expect(log).toHaveBeenCalledOnce()
  await signal({ user: 'mila' })
  await expect.poll(() => mila.events).toEqual(['ready', 'ready', 'user'])
})

test('a stream is forgotten when its page leaves, and closing ends the others', async () => {
  const { live } = start()
  const [mila, sanne] = [listen('mila'), listen('sanne')]
  expect(live.openStreams()).toBe(2)
  mila.leave()
  await expect.poll(() => mila.ended).toBe(true)
  expect(live.openStreams()).toBe(1)

  await live.close()
  await expect.poll(() => sanne.ended).toBe(true)
  const late = listen('late')
  await expect.poll(() => late.ended).toBe(true)
  expect(live.openStreams()).toBe(0)
})
