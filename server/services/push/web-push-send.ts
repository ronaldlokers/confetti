import { lookup } from 'node:dns'
import { request } from 'node:https'
import type { LookupFunction } from 'node:net'
import { env } from 'node:process'
import { generateRequestDetails } from 'web-push'

import { isPrivateIp } from '#server/utils/private-ip'
import type { PushSend } from './send-reminders'

const DEADLINE = 10_000

// The address comes from the browser, so the name is checked where it is resolved: what is connected to is what was checked.
const publicLookup: LookupFunction = (hostname, options, callback) => {
  lookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error, [])
    if (addresses.some(({ address, family }) => isPrivateIp(address, family))) return callback(new Error(`${hostname} is a private address`), [])
    if (options.all) callback(null, addresses)
    else callback(null, addresses[0]!.address, addresses[0]!.family)
  })
}

// web-push builds the request; sending it here gives a deadline for the whole exchange and reads no response body.
function post(endpoint: string, { method, headers, body }: { method: string, headers: Record<string, string | number>, body: Buffer | null }) {
  return new Promise<number>((resolve, reject) => {
    const sending = request(endpoint, { method, headers, lookup: publicLookup, signal: AbortSignal.timeout(DEADLINE) }, (response) => {
      resolve(response.statusCode!)
      response.destroy()
    })
    sending.on('error', reject)
    sending.end(body)
  })
}

export const webPushSend: PushSend = async ({ endpoint, p256dh, auth }, payload, keys) => {
  // Push services want a way to reach the sender; without an https address there is only a placeholder.
  const subject = env.CONFETTI_URL?.startsWith('https:') ? env.CONFETTI_URL : 'mailto:confetti@localhost'
  try {
    const details = generateRequestDetails({ endpoint, keys: { p256dh, auth } }, JSON.stringify(payload), {
      vapidDetails: { subject, ...keys },
      TTL: 24 * 60 * 60
    })
    const status = await post(endpoint, details)
    if (status >= 200 && status < 300) return 'sent'
    if (status === 404 || status === 410) return 'gone'
    console.warn(`Push notification refused with status ${status}, trying again in a minute`)
    return 'failed'
  } catch (error) {
    console.warn(`Push notification failed, trying again in a minute: ${error instanceof Error ? error.message : error}`)
    return 'failed'
  }
}
