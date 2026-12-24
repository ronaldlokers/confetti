import { authClient } from '~~/lib/auth-client'

export default defineNuxtRouteMiddleware(async (to) => {
  // An invitation page shows the link to people who are not signed in yet; the API reference is public.
  if (['/login', '/register', '/docs/api'].includes(to.path) || to.path.startsWith('/join/')) return

  const { data: session } = await authClient.useSession(useFetch)
  if (!session.value) {
    return navigateTo({ path: '/login', query: { redirect: to.fullPath } })
  }
})
