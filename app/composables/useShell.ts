import type { DropdownMenuItem } from '@nuxt/ui'
import type { InjectionKey } from 'vue'
import type { ProjectSummaryResponse } from '#shared/contracts/project'

export type ShellLink = { key: string, label: string, to: string, icon?: string, active: boolean }

/** What the top bar and rail show; the layout owns the data, every page draws it. */
export type Shell = {
  /** The project of the open page, archived or not. */
  project: ProjectSummaryResponse | undefined
  projects: ProjectSummaryResponse[]
  rail: ShellLink[]
  /** Reminders that are overdue or due today. */
  dueReminders: number
  /** The Plan sub-tabs on a Plan page, otherwise empty. */
  tabs: ShellLink[]
  userName: string
  initials: string
  userMenu: DropdownMenuItem[][]
  searchKbds: string[]
  openSearch: () => void
}

export const SHELL_KEY: InjectionKey<Shell> = Symbol('shell')

export function useShell() {
  const shell = inject(SHELL_KEY)
  if (!shell) throw new Error('useShell needs the default layout')
  return shell
}
