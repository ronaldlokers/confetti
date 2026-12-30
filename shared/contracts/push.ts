import { z } from 'zod'

// The server calls this address, so only a public https host name: no IP address, localhost or single-label name.
// A name that resolves to a private address passes here and is refused when the server connects.
function isPublicHttps(value: string) {
  if (!URL.canParse(value)) return false
  const { protocol, hostname } = new URL(value)
  const host = hostname.replace(/\.$/, '')
  return protocol === 'https:' && host.includes('.') && !host.endsWith('.localhost')
    && !host.startsWith('[') && !/^[\d.]+$/.test(host)
}

export const pushSubscriptionSchema = z.object({
  endpoint: z.string().max(2000).refine(isPublicHttps, 'Not a push service address'),
  keys: z.object({ p256dh: z.string().min(1).max(200), auth: z.string().min(1).max(100) })
})

export type PushSubscriptionInput = z.infer<typeof pushSubscriptionSchema>

export type PushDevice = { id: string, name: string, endpoint: string, createdAt: string, lastNotifiedAt: string | null }

/** What a browser or phone is called in the device list. An installed iOS app sends no browser name. */
export function deviceName(userAgent: string) {
  const find = (names: [RegExp, string][]) => names.find(([pattern]) => pattern.test(userAgent))?.[1]
  const system = find([[/iPhone/, 'iPhone'], [/iPad/, 'iPad'], [/Android/, 'Android'], [/Windows/, 'Windows'], [/Mac OS X/, 'macOS'], [/CrOS/, 'ChromeOS'], [/Linux/, 'Linux']])
  const browser = find([[/Edg(e|A|iOS)?\//, 'Edge'], [/OPR\//, 'Opera'], [/Firefox|FxiOS/, 'Firefox'], [/Chrome|CriOS/, 'Chrome'], [/Safari/, 'Safari']])
    ?? (system === 'iPhone' || system === 'iPad' ? 'Confetti app' : 'Browser')
  return system ? `${browser} on ${system}` : browser
}
