import { inArray } from 'drizzle-orm'

import type { Database } from '../../database/index.ts'
import { installSetting } from '../../database/schema/install-setting.ts'
import { THEME_FIELDS, THEMES } from '../../../shared/constants/themes.ts'
import type { DefaultThemes, DefaultThemesInput } from '../../../shared/contracts/admin.ts'

const settings = { light: 'default_light_theme', dark: 'default_dark_theme' } as const
const modes = ['light', 'dark'] as const

/** The themes of everyone who has not picked one, and of the sign-in pages. */
export async function getDefaultThemes(database: Pick<Database, 'select'>): Promise<DefaultThemes> {
  const rows = await database.select().from(installSetting).where(inArray(installSetting.name, Object.values(settings)))
  // A stored theme that a later version no longer has counts as unset.
  const of = <Id extends string>(mode: keyof typeof settings, themes: readonly [{ id: Id }, ...{ id: Id }[]]) => {
    const stored = rows.find(row => row.name === settings[mode])?.value
    return themes.find(theme => theme.id === stored)?.id ?? themes[0].id
  }
  return { lightTheme: of('light', THEMES.light), darkTheme: of('dark', THEMES.dark) }
}

export async function setDefaultThemes(database: Pick<Database, 'insert' | 'select'>, input: DefaultThemesInput) {
  for (const mode of modes) {
    const value = input[THEME_FIELDS[mode]]
    if (!value) continue
    await database.insert(installSetting).values({ name: settings[mode], value })
      .onConflictDoUpdate({ target: installSetting.name, set: { value, updatedAt: new Date() } })
  }
  return getDefaultThemes(database)
}
