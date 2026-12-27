import { describe, expect, test } from 'vitest'

import { installSetting } from '#server/database/schema/install-setting'
import { getDefaultThemes, setDefaultThemes } from '#server/services/admin/default-themes'
import { inRollbackTransaction } from '~~/test/helpers/database'

describe('default themes', () => {
  test('are Confetti until set, change one mode at a time and skip a theme that is gone', async () => {
    await inRollbackTransaction(async (database) => {
      await database.delete(installSetting)
      expect(await getDefaultThemes(database)).toEqual({ lightTheme: 'confetti-light', darkTheme: 'confetti-dark' })
      await setDefaultThemes(database, { darkTheme: 'dracula' })
      await setDefaultThemes(database, { darkTheme: 'nord' })
      expect(await setDefaultThemes(database, { lightTheme: 'latte' })).toEqual({ lightTheme: 'latte', darkTheme: 'nord' })
      await database.update(installSetting).set({ value: 'gone' })
      expect(await getDefaultThemes(database)).toEqual({ lightTheme: 'confetti-light', darkTheme: 'confetti-dark' })
    })
  })
})
