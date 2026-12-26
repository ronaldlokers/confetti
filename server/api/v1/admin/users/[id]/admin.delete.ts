import { defineEventHandler } from 'nuxt/server'

import { setAdminRoute } from '#server/utils/admin-route'

export default defineEventHandler(event => setAdminRoute(event, false))
