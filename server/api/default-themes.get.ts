import { defineEventHandler } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { getDefaultThemes } from '#server/services/admin/default-themes'

// Public: the sign-in pages wear these too.
export default defineEventHandler(() => getDefaultThemes(useDatabase()))
