import { auth } from '~~/lib/auth'

export default defineEventHandler((event) => {
  return auth.handler(authRequest(event))
})
