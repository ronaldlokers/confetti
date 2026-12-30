import { z } from 'zod'

// The server calls this address, so only a public https host name: no IP address, localhost or single-label name.
// ponytail: a name that resolves to a private address still passes; check the resolved address if that matters.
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
