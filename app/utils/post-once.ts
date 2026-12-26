const unanswered = new Map<string, string>()

// Not crypto.randomUUID(): browsers only have it over HTTPS, and Confetti also runs over plain HTTP.
const newKey = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('')

/**
 * Creates something with a POST that is safe to send again: when no answer came (or a 5xx), the same request reuses its
 * Idempotency-Key, so the server does not create it twice. Any other answer ends that, and the same input creates anew.
 */
export async function postOnce<T>(url: string, body: object, fetch: typeof $fetch = $fetch): Promise<T> {
  const request = JSON.stringify([url, body])
  const key = unanswered.get(request) ?? newKey()
  unanswered.set(request, key)
  try {
    // The address is any text: resolving the route's type is too deep for TypeScript.
    const response = await (fetch as (url: string, options: object) => Promise<unknown>)(url, { method: 'POST', body, headers: { 'idempotency-key': key } })
    unanswered.delete(request)
    return response as T
  } catch (error) {
    const { statusCode } = error as { statusCode?: number }
    if (statusCode && statusCode < 500) unanswered.delete(request)
    throw error
  }
}
