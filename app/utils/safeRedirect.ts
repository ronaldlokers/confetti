/** Where to go after signing in: only a path inside this app, never another site. */
export function safeRedirect(value: unknown) {
  return typeof value === 'string' && /^\/(?![/\\])/.test(value) ? value : '/'
}
